from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from . import database
from .ai_service import extract, prioritize, productivity_insight, summarize
from .models import ExtractRequest, ExtractResponse, InsightRequest, InsightResponse, PrioritizeRequest, TaskRecord, TaskSyncRequest, TextRequest

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("tasklens.api")


@asynccontextmanager
async def lifespan(_: FastAPI):
    database.initialize()
    logger.info("TaskLens SQLite database initialized")
    yield


app = FastAPI(title="TaskLens AI API", version="1.0.0", lifespan=lifespan)
origins = [item.strip() for item in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if item.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False, allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["Content-Type"])


@app.get("/api/health")
async def health() -> dict[str, object]:
    return {"status": "ok", "ai_configured": bool(os.getenv("GEMINI_API_KEY", "").strip())}


@app.get("/api/tasks", response_model=list[TaskRecord])
async def get_tasks() -> list[TaskRecord]:
    return database.list_tasks()


@app.post("/api/tasks", response_model=TaskRecord, status_code=201)
async def create_task(task: TaskRecord) -> TaskRecord:
    try:
        database.put_task(task)
    except Exception as error:
        logger.exception("Could not save task")
        raise HTTPException(status_code=500, detail="Could not save task.") from error
    return task


@app.post("/api/tasks/sync", response_model=list[TaskRecord])
async def sync_tasks(payload: TaskSyncRequest) -> list[TaskRecord]:
    try:
        return database.put_tasks(payload.tasks, payload.deletedIds)
    except Exception as error:
        logger.exception("Task synchronization failed")
        raise HTTPException(status_code=500, detail="Task synchronization failed.") from error


@app.put("/api/tasks/{task_id}", response_model=TaskRecord)
async def update_task(task_id: str, task: TaskRecord) -> TaskRecord:
    if task_id != task.id:
        raise HTTPException(status_code=400, detail="Task ID in path and body must match.")
    if not any(existing.id == task_id for existing in database.list_tasks()):
        raise HTTPException(status_code=404, detail="Task not found.")
    database.put_task(task)
    return task


@app.delete("/api/tasks/{task_id}", status_code=204)
async def remove_task(task_id: str) -> Response:
    if not database.delete_task(task_id):
        raise HTTPException(status_code=404, detail="Task not found.")
    return Response(status_code=204)


@app.post("/api/ai/extract-tasks", response_model=ExtractResponse)
async def extract_tasks(payload: ExtractRequest) -> ExtractResponse:
    return await extract(payload)


@app.post("/api/ai/summarize")
async def summarize_text(payload: TextRequest) -> dict[str, str]:
    summary, provider = await summarize(payload.text)
    return {"summary": summary, "provider": provider}


@app.post("/api/ai/prioritize")
async def prioritize_tasks(payload: PrioritizeRequest) -> dict[str, object]:
    task_ids, reasoning = prioritize(payload.tasks)
    return {"taskIds": task_ids, "reasoning": reasoning, "provider": "local"}


@app.post("/api/ai/insights", response_model=InsightResponse)
async def get_productivity_insight(payload: InsightRequest) -> InsightResponse:
    insight, provider = await productivity_insight(payload)
    return InsightResponse(insight=insight, provider=provider)

