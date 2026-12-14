import { openDB } from "idb";
import type { Task } from "./types";

const database = openDB("tasklens-local", 1, {
  upgrade(db) {
    if (!db.objectStoreNames.contains("tasks")) {
      db.createObjectStore("tasks", { keyPath: "id" });
    }
    if (!db.objectStoreNames.contains("metadata")) {
      db.createObjectStore("metadata");
    }
  },
});

export async function readLocalTasks(): Promise<Task[]> {
  const db = await database;
  return db.getAll("tasks");
}

export async function writeLocalTasks(tasks: Task[]): Promise<void> {
  const db = await database;
  const tx = db.transaction("tasks", "readwrite");
  await tx.store.clear();
  await Promise.all([...tasks.map((task) => tx.store.put(task)), tx.done]);
}

export async function addDeletedTaskId(id: string): Promise<void> {
  const db = await database;
  const ids = await db.get("metadata", "deletedIds") as string[] | undefined;
  await db.put("metadata", [...new Set([...(ids ?? []), id])], "deletedIds");
}

export async function readDeletedTaskIds(): Promise<string[]> {
  const db = await database;
  return (await db.get("metadata", "deletedIds") as string[] | undefined) ?? [];
}

export async function clearDeletedTaskIds(acknowledgedIds: string[]): Promise<void> {
  if (!acknowledgedIds.length) return;
  const db = await database;
  const tx = db.transaction("metadata", "readwrite");
  const current = await tx.store.get("deletedIds") as string[] | undefined;
  const acknowledged = new Set(acknowledgedIds);
  const remaining = (current ?? []).filter((id) => !acknowledged.has(id));
  if (remaining.length) await tx.store.put(remaining, "deletedIds");
  else await tx.store.delete("deletedIds");
  await tx.done;
}
