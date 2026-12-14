from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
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
            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        """)


def list_tasks() -> list[TaskRecord]:
    with connection() as db:
        rows = db.execute("SELECT payload FROM tasks ORDER BY updated_at DESC").fetchall()
    return [TaskRecord.model_validate(json.loads(row["payload"])) for row in rows]


def put_task(task: TaskRecord) -> None:
    payload = task.model_dump_json()
    with connection() as db:
        db.execute(
            """INSERT INTO tasks (id, payload, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at
            WHERE julianday(excluded.updated_at) >= julianday(tasks.updated_at)""",
            (task.id, payload, task.updatedAt),
        )


def put_tasks(tasks: list[TaskRecord], deleted_ids: list[str]) -> list[TaskRecord]:
    deleted = set(deleted_ids)
    with connection() as db:
        db.executemany("DELETE FROM tasks WHERE id = ?", [(task_id,) for task_id in deleted_ids])
        for task in tasks:
            if task.id in deleted:
                continue
            db.execute(
                """INSERT INTO tasks (id, payload, updated_at) VALUES (?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at
                WHERE julianday(excluded.updated_at) >= julianday(tasks.updated_at)""",
                (task.id, task.model_dump_json(), task.updatedAt),
            )
        rows = db.execute("SELECT payload FROM tasks ORDER BY julianday(updated_at) DESC").fetchall()
    return [TaskRecord.model_validate(json.loads(row["payload"])) for row in rows]


def delete_task(task_id: str) -> bool:
    with connection() as db:
        cursor = db.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
        return cursor.rowcount > 0

