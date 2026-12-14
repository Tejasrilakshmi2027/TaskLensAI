import asyncio
import json
import os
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


class TaskLensApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        os.environ["DATABASE_PATH"] = str(Path(self.temp_dir.name) / "tasks.db")
        os.environ.pop("GEMINI_API_KEY", None)
        self.client_context = TestClient(app)
        self.client = self.client_context.__enter__()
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
