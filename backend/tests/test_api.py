import asyncio
import json
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient

import httpx

from app.ai_service import extract, local_extract
from app.main import app
from app.models import ExtractRequest, ExtractedTask
from app.auth import hash_session_token
from app import database


class TaskLensApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        os.environ["DATABASE_PATH"] = str(Path(self.temp_dir.name) / "tasks.db")
        os.environ["COOKIE_SECURE"] = "false"
        os.environ.pop("GEMINI_API_KEY", None)
        self.client_context = TestClient(app)
        self.client = self.client_context.__enter__()
        registration = self.client.post("/api/auth/register", json={
            "name": "Test User",
            "email": "test@example.com",
            "password": "secure-test-password-1",
        })
        self.assertEqual(registration.status_code, 201)
        with database.connection() as db:
            password_hash = db.execute("SELECT password_hash FROM users WHERE id = ?", (registration.json()["user"]["id"],)).fetchone()["password_hash"]
        self.assertTrue(password_hash.startswith("scrypt$"))
        self.assertNotIn("secure-test-password-1", password_hash)
        cookie = registration.headers["set-cookie"].lower()
        self.assertIn("httponly", cookie)
        self.assertIn("samesite=strict", cookie)
        self.assertIn("path=/api", cookie)
        self.client.headers.update({"X-CSRF-Token": registration.json()["csrfToken"]})
        self.user_id = registration.json()["user"]["id"]
        self.task = {
            "id": "test-task-1",
            "title": "Finish the lab report",
            "description": "Review experiment data.",
            "category": "Education",
            "priority": "High",
            "dueDate": "2030-05-01",
            "completed": False,
            "estimatedMinutes": 90,
            "source": "manual",
            "createdAt": "2030-04-30T12:00:00Z",
            "updatedAt": "2030-04-30T12:00:00Z",
        }

    def tearDown(self) -> None:
        self.client_context.__exit__(None, None, None)
        self.temp_dir.cleanup()

    def test_task_crud_and_sync_tombstones(self) -> None:
        response = self.client.post("/api/tasks", json=self.task)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["title"], self.task["title"])
        self.assertEqual(len(self.client.get("/api/tasks").json()), 1)

        updated = {**self.task, "title": "Finish and submit the lab report", "updatedAt": "2030-04-30T13:00:00Z"}
        response = self.client.put(f"/api/tasks/{self.task['id']}", json=updated)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["title"], updated["title"])

        response = self.client.post("/api/tasks/sync", json={"tasks": [], "deletedIds": [self.task["id"]]})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])
        self.assertEqual(self.client.get("/api/tasks").json(), [])

    def test_registration_rejects_duplicate_and_invalid_credentials(self) -> None:
        duplicate = self.client.post("/api/auth/register", json={
            "name": "Different Name",
            "email": "TEST@example.com",
            "password": "secure-test-password-2",
        })
        self.assertEqual(duplicate.status_code, 409)
        invalid = self.client.post("/api/auth/register", json={
            "name": " ",
            "email": "not-an-email",
            "password": "short",
        })
        self.assertEqual(invalid.status_code, 422)

    def test_login_is_rate_limited(self) -> None:
        for _ in range(10):
            response = self.client.post("/api/auth/login", json={
                "email": "missing@example.com",
                "password": "wrong-password-123",
            })
            self.assertEqual(response.status_code, 401)
        limited = self.client.post("/api/auth/login", json={
            "email": "missing@example.com",
            "password": "wrong-password-123",
        })
        self.assertEqual(limited.status_code, 429)

    def test_login_and_logout(self) -> None:
        self.client.post("/api/auth/logout")
        response = self.client.post("/api/auth/login", json={
            "email": "test@example.com",
            "password": "secure-test-password-1",
        })
        self.assertEqual(response.status_code, 200)
        self.client.headers["X-CSRF-Token"] = response.json()["csrfToken"]
        self.assertEqual(self.client.get("/api/auth/session").json()["user"]["id"], self.user_id)
        self.assertEqual(self.client.post("/api/auth/logout").status_code, 204)
        self.assertEqual(self.client.get("/api/tasks").status_code, 401)

    def test_failed_login_and_expired_session(self) -> None:
        self.client.post("/api/auth/logout")
        failed = self.client.post("/api/auth/login", json={
            "email": "test@example.com",
            "password": "wrong-password-123",
        })
        self.assertEqual(failed.status_code, 401)
        self.assertEqual(failed.json()["detail"], "Email or password is incorrect.")
        logged_in = self.client.post("/api/auth/login", json={
            "email": "test@example.com",
            "password": "secure-test-password-1",
        })
        self.assertEqual(logged_in.status_code, 200)
        token = self.client.cookies.get("tasklens_session")
        session_hash = hash_session_token(token)
        with database.connection() as db:
            db.execute("UPDATE sessions SET expires_at = '2000-01-01T00:00:00+00:00' WHERE token_hash = ?", (session_hash,))
        self.assertEqual(self.client.get("/api/tasks").status_code, 401)

    def test_unauthenticated_and_csrf_protected_requests(self) -> None:
        self.client.post("/api/auth/logout")
        self.assertEqual(self.client.get("/api/tasks").status_code, 401)
        self.assertEqual(self.client.post("/api/tasks", json=self.task).status_code, 401)
        self.assertEqual(self.client.post("/api/ai/summarize", json={"text": "private text"}).status_code, 401)
        self.assertEqual(self.client.post("/api/ai/extract-tasks", json={"text": "Write a report"}).status_code, 401)
        self.assertEqual(self.client.post("/api/ai/prioritize", json={"tasks": []}).status_code, 401)
        self.assertEqual(self.client.post("/api/ai/insights", json={"tasks": [], "timezone": "UTC"}).status_code, 401)
        response = self.client.post("/api/auth/login", json={
            "email": "test@example.com",
            "password": "secure-test-password-1",
        })
        self.assertEqual(response.status_code, 200)
        self.client.headers.pop("X-CSRF-Token", None)
        self.assertEqual(self.client.post("/api/tasks", json=self.task).status_code, 403)

    def test_existing_unowned_tasks_migrate_without_being_assigned_to_an_account(self) -> None:
        original_path = os.environ["DATABASE_PATH"]
        migration_path = Path(self.temp_dir.name) / "legacy.db"
        try:
            os.environ["DATABASE_PATH"] = str(migration_path)
            with sqlite3.connect(migration_path) as db:
                db.execute("CREATE TABLE tasks (id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)")
                db.execute("INSERT INTO tasks VALUES (?, ?, ?)", (
                    self.task["id"],
                    json.dumps(self.task),
                    self.task["updatedAt"],
                ))
            database.initialize()
            with database.connection() as db:
                row = db.execute("SELECT user_id FROM tasks WHERE id = ?", (self.task["id"],)).fetchone()
            self.assertIsNone(row["user_id"])
            self.assertEqual(database.list_tasks(self.user_id), [])
        finally:
            os.environ["DATABASE_PATH"] = original_path

    def test_tasks_are_isolated_between_accounts_for_crud_and_sync(self) -> None:
        self.assertEqual(self.client.post("/api/tasks", json=self.task).status_code, 201)
        second = TestClient(app)
        try:
            registered = second.post("/api/auth/register", json={
                "name": "Other User",
                "email": "other@example.com",
                "password": "secure-test-password-2",
            })
            second.headers.update({"X-CSRF-Token": registered.json()["csrfToken"]})
            self.assertEqual(second.get("/api/tasks").json(), [])
            hidden_update = second.put(f"/api/tasks/{self.task['id']}", json={**self.task, "title": "stolen"})
            self.assertEqual(hidden_update.status_code, 404)
            self.assertEqual(second.delete(f"/api/tasks/{self.task['id']}").status_code, 404)
            sync = second.post("/api/tasks/sync", json={"tasks": [], "deletedIds": [self.task["id"]]})
            self.assertEqual(sync.json(), [])
            self.assertEqual(self.client.get("/api/tasks").json()[0]["title"], self.task["title"])
            same_id = second.post("/api/tasks", json={**self.task, "title": "Other account task"})
            self.assertEqual(same_id.status_code, 201)
            self.assertEqual(second.get("/api/tasks").json()[0]["title"], "Other account task")
            self.assertEqual(self.client.get("/api/tasks").json()[0]["title"], self.task["title"])
        finally:
            second.close()

    def test_account_switching_returns_only_the_active_account_tasks(self) -> None:
        self.client.post("/api/tasks", json=self.task)
        self.assertEqual(self.client.post("/api/auth/logout").status_code, 204)
        other = self.client.post("/api/auth/register", json={
            "name": "Second User",
            "email": "second@example.com",
            "password": "secure-test-password-2",
        })
        self.assertEqual(other.status_code, 201)
        self.client.headers["X-CSRF-Token"] = other.json()["csrfToken"]
        self.assertEqual(self.client.get("/api/tasks").json(), [])
        self.client.post("/api/auth/logout")
        first = self.client.post("/api/auth/login", json={
            "email": "test@example.com",
            "password": "secure-test-password-1",
        })
        self.client.headers["X-CSRF-Token"] = first.json()["csrfToken"]
        self.assertEqual(self.client.get("/api/tasks").json()[0]["title"], self.task["title"])

    def test_sync_upsert_does_not_duplicate_records(self) -> None:
        for _ in range(2):
            response = self.client.post("/api/tasks/sync", json={"tasks": [self.task], "deletedIds": []})
            self.assertEqual(response.status_code, 200)
        self.assertEqual(len(self.client.get("/api/tasks").json()), 1)

    def test_sync_does_not_replace_a_newer_task_with_a_stale_snapshot(self) -> None:
        newer = {**self.task, "title": "Latest title", "updatedAt": "2030-04-30T19:30:00+05:30"}
        older = {**self.task, "title": "Stale title", "updatedAt": "2030-04-30T13:00:00Z"}
        self.client.post("/api/tasks/sync", json={"tasks": [newer], "deletedIds": []})
        response = self.client.post("/api/tasks/sync", json={"tasks": [older], "deletedIds": []})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()[0]["title"], "Latest title")
        self.assertEqual(response.json()[0]["updatedAt"], "2030-04-30T14:00:00.000Z")

    def test_sync_deletion_wins_over_a_same_batch_task_snapshot(self) -> None:
        response = self.client.post("/api/tasks/sync", json={"tasks": [self.task], "deletedIds": [self.task["id"]]})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])

    def test_invalid_priority_is_rejected(self) -> None:
        response = self.client.post("/api/tasks", json={**self.task, "priority": "Extreme"})
        self.assertEqual(response.status_code, 422)

    def test_health_does_not_require_ai_credentials(self) -> None:
        response = self.client.get("/api/health")
        self.assertEqual(response.json(), {"status": "ok", "ai_configured": False})

    def test_extract_endpoint_returns_reviewable_task_data(self) -> None:
        response = self.client.post("/api/ai/extract-tasks", json={
            "text": "Finish the Java assignment tomorrow and prepare for the coding test on Friday",
            "source": "voice",
            "timezone": "Asia/Kolkata",
        })
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["provider"], "local")
        self.assertEqual(len(body["tasks"]), 2)
        self.assertIn("deadlineExplicit", body["tasks"][0])
        self.assertEqual(body["tasks"][0]["source"], "voice")
        self.assertEqual(body["tasks"][0]["category"], "Education")
        self.assertEqual(body["tasks"][0]["title"], "Finish the Java assignment")
        self.assertIsNone(body["tasks"][0]["priority"])
        self.assertIsNone(body["tasks"][0]["estimatedMinutes"])
        self.assertEqual(body["tasks"][1]["category"], "Education")

    def test_productivity_insight_uses_real_task_counts(self) -> None:
        self.client.post("/api/tasks", json=self.task)
        response = self.client.post("/api/ai/insights", json={"tasks": [self.task], "timezone": "UTC"})
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["provider"], "local")
        self.assertIn("1 open task", body["insight"])

    def test_summary_endpoint_reports_provider(self) -> None:
        response = self.client.post("/api/ai/summarize", json={"text": "Finish the lab report. Review the charts before submitting."})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["provider"], "local")
        self.assertIn("Finish the lab report", response.json()["summary"])

    def test_ai_task_analysis_uses_owned_server_records_not_client_payload(self) -> None:
        self.client.post("/api/tasks", json=self.task)
        altered = {**self.task, "completed": True, "priority": "Low"}
        response = self.client.post("/api/ai/insights", json={"tasks": [altered], "timezone": "UTC"})
        self.assertEqual(response.status_code, 200)
        foreign = {**self.task, "id": "not-owned"}
        response = self.client.post("/api/ai/insights", json={"tasks": [foreign], "timezone": "UTC"})
        self.assertEqual(response.status_code, 404)

    def test_local_extraction_keeps_missing_dates_unknown(self) -> None:
        response = local_extract(ExtractRequest(text="Finish the database assignment", source="voice", timezone="UTC"))
        self.assertEqual(response.provider, "local")
        self.assertEqual(len(response.tasks), 1)
        self.assertIsNone(response.tasks[0].deadline)
        self.assertFalse(response.tasks[0].deadline_explicit)
        self.assertIsNone(response.tasks[0].priority)
        self.assertIsNone(response.tasks[0].estimated_minutes)

    def test_explicit_relative_deadline_uses_user_timezone(self) -> None:
        now = datetime(2030, 4, 30, 10, 0, tzinfo=ZoneInfo("Asia/Kolkata"))
        response = local_extract(ExtractRequest(text="Submit the project tomorrow", source="manual", timezone="Asia/Kolkata"), now=now)
        self.assertEqual(response.tasks[0].deadline.date().isoformat(), "2030-05-01")
        self.assertEqual(response.tasks[0].deadline.utcoffset().total_seconds(), 19800)
        self.assertFalse(response.tasks[0].deadline_time_explicit)

    def test_explicit_deadline_time_is_preserved_and_date_is_removed_from_title(self) -> None:
        now = datetime(2030, 4, 30, 10, 0, tzinfo=ZoneInfo("UTC"))
        response = local_extract(ExtractRequest(text="Submit the project by 2030-05-01 at 9:30 am", source="manual", timezone="UTC"), now=now)
        task = response.tasks[0]
        self.assertEqual(task.title, "Submit the project")
        self.assertEqual(task.deadline.isoformat(), "2030-05-01T09:30:00+00:00")
        self.assertTrue(task.deadline_time_explicit)

    def test_explicit_24_hour_deadline_time_is_preserved(self) -> None:
        now = datetime(2030, 4, 30, 10, 0, tzinfo=ZoneInfo("UTC"))
        response = local_extract(ExtractRequest(text="Submit the report tomorrow at 15:30", source="manual", timezone="UTC"), now=now)
        task = response.tasks[0]
        self.assertEqual(task.title, "Submit the report")
        self.assertEqual(task.deadline.isoformat(), "2030-05-01T15:30:00+00:00")
        self.assertTrue(task.deadline_time_explicit)

    def test_invalid_explicit_time_never_becomes_a_date_only_deadline(self) -> None:
        response = local_extract(ExtractRequest(text="Submit the report by 2030-05-01 at 25:99", source="manual", timezone="UTC"))
        self.assertIsNone(response.tasks[0].deadline)
        self.assertFalse(response.tasks[0].deadline_explicit)
        self.assertIn("time appears invalid", response.tasks[0].clarification)

    def test_local_extraction_does_not_infer_priority(self) -> None:
        now = datetime(2030, 4, 30, 10, 0, tzinfo=ZoneInfo("UTC"))
        dated = local_extract(ExtractRequest(text="Submit the assignment tomorrow", source="manual", timezone="UTC"), now=now).tasks[0]
        ordinary = local_extract(ExtractRequest(text="Buy groceries", source="manual", timezone="UTC"), now=now).tasks[0]
        self.assertIsNone(dated.priority)
        self.assertIsNotNone(dated.deadline)
        self.assertIsNone(ordinary.priority)

    def test_local_extraction_uses_only_explicit_priority_signals(self) -> None:
        now = datetime(2030, 4, 30, 10, 0, tzinfo=ZoneInfo("UTC"))
        response = local_extract(ExtractRequest(text="Finish the urgent report", source="manual", timezone="UTC"), now=now)
        self.assertEqual(response.tasks[0].priority, "Urgent")

    def test_local_extraction_ignores_non_actionable_text(self) -> None:
        response = local_extract(ExtractRequest(text="The meeting is tomorrow", source="manual", timezone="UTC"))
        self.assertEqual(response.tasks, [])

    def test_unflagged_gemini_deadline_is_discarded(self) -> None:
        task = ExtractedTask.model_validate({
            "title": "Submit report",
            "deadline": "2030-05-01T00:00:00Z",
            "deadlineExplicit": False,
            "deadlineTimeExplicit": True,
        })
        self.assertIsNone(task.deadline)
        self.assertFalse(task.deadline_time_explicit)

    def test_gemini_key_is_sent_in_backend_header_only(self) -> None:
        captured: dict[str, object] = {}
        candidate = {"tasks": [{"title": "Send the proposal", "priority": None}], "summary": "Found one task."}

        class FakeResponse:
            def raise_for_status(self) -> None:
                return None

            def json(self) -> dict[str, object]:
                return {"candidates": [{"content": {"parts": [{"text": json.dumps(candidate)}]}}]}

        class FakeClient:
            def __init__(self, **_: object) -> None:
                pass

            async def __aenter__(self) -> "FakeClient":
                return self

            async def __aexit__(self, *_: object) -> None:
                return None

            async def post(self, url: str, *, headers: dict[str, str], json: dict[str, object]) -> FakeResponse:
                captured.update({"url": url, "headers": headers, "body": json})
                return FakeResponse()

        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key-not-for-production"}), patch("app.ai_service.httpx.AsyncClient", FakeClient):
            result = asyncio.run(extract(ExtractRequest(text="Send the proposal", source="manual")))

        self.assertEqual(result.provider, "gemini")
        self.assertEqual(captured["headers"]["x-goog-api-key"], "test-key-not-for-production")
        self.assertNotIn("test-key-not-for-production", str(captured["url"]))
        self.assertNotIn("test-key-not-for-production", json.dumps(captured["body"]))

    def test_gemini_rate_limit_retries_then_succeeds(self) -> None:
        call_count = 0
        candidate = {"tasks": [{"title": "Send the proposal"}], "summary": "Found one task."}

        class FakeResponse:
            def __init__(self, rate_limited: bool, url: str) -> None:
                self.rate_limited = rate_limited
                self.url = url

            def raise_for_status(self) -> None:
                if self.rate_limited:
                    request = httpx.Request("POST", self.url)
                    response = httpx.Response(429, headers={"Retry-After": "0"}, request=request)
                    raise httpx.HTTPStatusError("rate limited", request=request, response=response)

            def json(self) -> dict[str, object]:
                return {"candidates": [{"content": {"parts": [{"text": json.dumps(candidate)}]}}]}

        class FakeClient:
            def __init__(self, **_: object) -> None:
                pass

            async def __aenter__(self) -> "FakeClient":
                return self

            async def __aexit__(self, *_: object) -> None:
                return None

            async def post(self, url: str, **_: object) -> FakeResponse:
                nonlocal call_count
                call_count += 1
                return FakeResponse(call_count == 1, url)

        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}), patch("app.ai_service.httpx.AsyncClient", FakeClient), patch("app.ai_service.asyncio.sleep", new=AsyncMock()):
            result = asyncio.run(extract(ExtractRequest(text="Send the proposal", source="manual")))

        self.assertEqual(result.provider, "gemini")
        self.assertEqual(call_count, 2)

    def test_gemini_empty_or_invalid_response_falls_back_to_local_rules(self) -> None:
        for content in ("not json", ""):
            class FakeResponse:
                def raise_for_status(self) -> None:
                    return None

                def json(self) -> dict[str, object]:
                    return {"candidates": [{"content": {"parts": [{"text": content}]}}]}

            class FakeClient:
                def __init__(self, **_: object) -> None:
                    pass

                async def __aenter__(self) -> "FakeClient":
                    return self

                async def __aexit__(self, *_: object) -> None:
                    return None

                async def post(self, *_: object, **__: object) -> FakeResponse:
                    return FakeResponse()

            with self.subTest(content=content), patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}), patch("app.ai_service.httpx.AsyncClient", FakeClient), patch("app.ai_service.asyncio.sleep", new=AsyncMock()):
                result = asyncio.run(extract(ExtractRequest(text="Finish the report tomorrow", source="manual", timezone="UTC")))
            self.assertEqual(result.provider, "local")
            self.assertEqual(len(result.tasks), 1)
            self.assertIsNone(result.tasks[0].priority)

    def test_extracted_task_accepts_camel_case_response_fields(self) -> None:
        task = ExtractedTask.model_validate({
            "title": "Prepare slides",
            "category": "Work",
            "priority": "Medium",
            "deadline": None,
            "deadlineExplicit": False,
            "estimatedMinutes": 25,
            "source": "ocr",
        })
        self.assertEqual(task.estimated_minutes, 25)


if __name__ == "__main__":
    unittest.main()
