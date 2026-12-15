from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

from .models import TaskRecord


def _database_path() -> Path:
    value = os.getenv("DATABASE_PATH", "./tasklens.db")
    path = Path(value)
    if not path.is_absolute():
        path = Path(__file__).resolve().parents[1] / path
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


@contextmanager
def connection() -> Iterator[sqlite3.Connection]:
    db = sqlite3.connect(_database_path(), timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    try:
        db.execute("PRAGMA journal_mode=WAL")
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def initialize() -> None:
    with connection() as db:
        db.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL COLLATE NOCASE UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)
        db.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                csrf_token TEXT NOT NULL,
                expires_at TEXT NOT NULL
            )
        """)
        db.execute("""
            CREATE TABLE IF NOT EXISTS auth_attempts (
                endpoint TEXT NOT NULL,
                ip_hash TEXT NOT NULL,
                attempted_at TEXT NOT NULL
            )
        """)
        db.execute("CREATE INDEX IF NOT EXISTS idx_sessions_expiration ON sessions(expires_at)")
        db.execute("CREATE INDEX IF NOT EXISTS idx_auth_attempts_window ON auth_attempts(endpoint, attempted_at)")
        db.execute("""
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                applied_at TEXT NOT NULL
            )
        """)

        task_columns = {row["name"] for row in db.execute("PRAGMA table_info(tasks)").fetchall()} if _table_exists(db, "tasks") else set()
        if not task_columns:
            _create_owned_tasks_table(db, "tasks")
        elif "user_id" not in task_columns:
            db.execute("ALTER TABLE tasks RENAME TO tasks_legacy")
            _create_owned_tasks_table(db, "tasks")
            db.execute("""
                INSERT INTO tasks (id, user_id, payload, updated_at)
                SELECT id, NULL, payload, updated_at FROM tasks_legacy
            """)
            db.execute("DROP TABLE tasks_legacy")
        db.execute("CREATE INDEX IF NOT EXISTS idx_tasks_user_updated ON tasks(user_id, updated_at)")
        db.execute(
            "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (1, ?)",
            (datetime.now(timezone.utc).isoformat(),),
        )
        db.execute("DELETE FROM sessions WHERE expires_at <= ?", (_now(),))


def _table_exists(db: sqlite3.Connection, name: str) -> bool:
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone() is not None


def _create_owned_tasks_table(db: sqlite3.Connection, name: str) -> None:
    db.execute(f"""
        CREATE TABLE {name} (
            id TEXT NOT NULL,
            user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
            payload TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, id)
        )
    """)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def create_user(user_id: str, name: str, email: str, password_hash: str) -> bool:
    with connection() as db:
        try:
            db.execute(
                "INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, name, email, password_hash, _now()),
            )
        except sqlite3.IntegrityError:
            return False
    return True


def find_user_by_email(email: str) -> sqlite3.Row | None:
    with connection() as db:
        return db.execute("SELECT id, name, email, password_hash FROM users WHERE email = ?", (email,)).fetchone()


def find_user(user_id: str) -> sqlite3.Row | None:
    with connection() as db:
        return db.execute("SELECT id, name, email FROM users WHERE id = ?", (user_id,)).fetchone()


def create_session(token_hash: str, user_id: str, csrf_token: str, expires_at: str) -> None:
    with connection() as db:
        db.execute("DELETE FROM sessions WHERE expires_at <= ?", (_now(),))
        db.execute(
            "INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)",
            (token_hash, user_id, csrf_token, expires_at),
        )


def find_session(token_hash: str) -> sqlite3.Row | None:
    with connection() as db:
        return db.execute("""
            SELECT s.user_id, s.csrf_token, s.expires_at, u.name, u.email
            FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > ?
        """, (token_hash, _now())).fetchone()


def delete_session(token_hash: str) -> None:
    with connection() as db:
        db.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))


def consume_rate_limit(endpoint: str, ip_address: str, limit: int, window_seconds: int) -> bool:
    ip_hash = hashlib.sha256(ip_address.encode("utf-8")).hexdigest()
    cutoff = (datetime.now(timezone.utc) - timedelta(seconds=window_seconds)).isoformat()
    with connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM auth_attempts WHERE attempted_at <= ?", (cutoff,))
        count = db.execute(
            "SELECT COUNT(*) AS count FROM auth_attempts WHERE endpoint = ? AND ip_hash = ? AND attempted_at > ?",
            (endpoint, ip_hash, cutoff),
        ).fetchone()["count"]
        if count >= limit:
            return False
        db.execute(
            "INSERT INTO auth_attempts(endpoint, ip_hash, attempted_at) VALUES (?, ?, ?)",
            (endpoint, ip_hash, _now()),
        )
    return True


def list_tasks(user_id: str) -> list[TaskRecord]:
    with connection() as db:
        rows = db.execute(
            "SELECT payload FROM tasks WHERE user_id = ? ORDER BY updated_at DESC",
            (user_id,),
        ).fetchall()
    return [TaskRecord.model_validate(json.loads(row["payload"])) for row in rows]


def get_owned_tasks(user_id: str, task_ids: list[str]) -> list[TaskRecord]:
    if not task_ids:
        return []
    placeholders = ",".join("?" for _ in task_ids)
    with connection() as db:
        rows = db.execute(
            f"SELECT payload FROM tasks WHERE user_id = ? AND id IN ({placeholders})",
            (user_id, *task_ids),
        ).fetchall()
    records = [TaskRecord.model_validate(json.loads(row["payload"])) for row in rows]
    return records if len(records) == len(set(task_ids)) == len(task_ids) else []


def put_task(user_id: str, task: TaskRecord) -> None:
    payload = task.model_dump_json()
    with connection() as db:
        db.execute(
            """INSERT INTO tasks (id, user_id, payload, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id, id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at
            WHERE julianday(excluded.updated_at) >= julianday(tasks.updated_at)""",
            (task.id, user_id, payload, task.updatedAt),
        )


def put_tasks(user_id: str, tasks: list[TaskRecord], deleted_ids: list[str]) -> list[TaskRecord]:
    deleted = set(deleted_ids)
    with connection() as db:
        db.executemany("DELETE FROM tasks WHERE user_id = ? AND id = ?", [(user_id, task_id) for task_id in deleted_ids])
        for task in tasks:
            if task.id in deleted:
                continue
            db.execute(
                """INSERT INTO tasks (id, user_id, payload, updated_at) VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id, id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at
                WHERE julianday(excluded.updated_at) >= julianday(tasks.updated_at)""",
                (task.id, user_id, task.model_dump_json(), task.updatedAt),
            )
        rows = db.execute(
            "SELECT payload FROM tasks WHERE user_id = ? ORDER BY julianday(updated_at) DESC",
            (user_id,),
        ).fetchall()
    return [TaskRecord.model_validate(json.loads(row["payload"])) for row in rows]


def delete_task(user_id: str, task_id: str) -> bool:
    with connection() as db:
        cursor = db.execute("DELETE FROM tasks WHERE user_id = ? AND id = ?", (user_id, task_id))
        return cursor.rowcount > 0
