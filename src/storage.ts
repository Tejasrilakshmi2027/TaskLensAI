import { openDB } from "idb";
import type { Task } from "./types";

const LEGACY_ACCOUNT = "__legacy_local__";
let activeAccountId = "";

const database = openDB("tasklens-local", 2, {
  upgrade(db, oldVersion, _newVersion, transaction) {
    if (!db.objectStoreNames.contains("tasks")) {
      db.createObjectStore("tasks", { keyPath: "id" });
    }
    if (!db.objectStoreNames.contains("metadata")) {
      db.createObjectStore("metadata");
    }
    if (!db.objectStoreNames.contains("taskRecords")) {
      const records = db.createObjectStore("taskRecords", { keyPath: ["accountId", "id"] });
      if (oldVersion < 2) {
        const legacyTasks = transaction.objectStore("tasks");
        void legacyTasks.openCursor().then(function copyNext(cursor) {
          if (!cursor) return;
          const task = cursor.value as Task;
          records.put({ ...task, accountId: LEGACY_ACCOUNT });
          return cursor.delete().then(() => cursor.continue()).then(copyNext);
        });
      }
    }
  },
});

export function setActiveAccount(accountId: string): void {
  activeAccountId = accountId;
}

export function accountStorageKey(key: string): string {
  if (!activeAccountId) throw new Error("No signed-in account is active.");
  return `tasklens:${activeAccountId}:${key}`;
}

export function readAccountPreference(key: string): string | null {
  return localStorage.getItem(accountStorageKey(key));
}

export function writeAccountPreference(key: string, value: string): void {
  localStorage.setItem(accountStorageKey(key), value);
}

export async function readLocalTasks(accountId: string): Promise<Task[]> {
  const db = await database;
  const records = await db.getAll("taskRecords", IDBKeyRange.bound([accountId, ""], [accountId, []]));
  return records.map(({ accountId: _accountId, ...task }) => task as Task);
}

export async function writeLocalTasks(accountId: string, tasks: Task[]): Promise<void> {
  const db = await database;
  const tx = db.transaction("taskRecords", "readwrite");
  const range = IDBKeyRange.bound([accountId, ""], [accountId, []]);
  let cursor = await tx.store.openCursor(range);
  while (cursor) {
    await cursor.delete();
    cursor = await cursor.continue();
  }
  await Promise.all([...tasks.map((task) => tx.store.put({ ...task, accountId })), tx.done]);
}

export async function addDeletedTaskId(accountId: string, id: string): Promise<void> {
  const db = await database;
  const key = `deletedIds:${accountId}`;
  const ids = await db.get("metadata", key) as string[] | undefined;
  await db.put("metadata", [...new Set([...(ids ?? []), id])], key);
}

export async function readDeletedTaskIds(accountId: string): Promise<string[]> {
  const db = await database;
  return (await db.get("metadata", `deletedIds:${accountId}`) as string[] | undefined) ?? [];
}

export async function clearDeletedTaskIds(accountId: string, acknowledgedIds: string[]): Promise<void> {
  if (!acknowledgedIds.length) return;
  const db = await database;
  const key = `deletedIds:${accountId}`;
  const tx = db.transaction("metadata", "readwrite");
  const current = await tx.store.get(key) as string[] | undefined;
  const acknowledged = new Set(acknowledgedIds);
  const remaining = (current ?? []).filter((id) => !acknowledged.has(id));
  if (remaining.length) await tx.store.put(remaining, key);
  else await tx.store.delete(key);
  await tx.done;
}
