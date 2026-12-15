from __future__ import annotations

import hmac
import logging
import os
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from . import database
from .ai_service import extract, prioritize, productivity_insight, summarize
from .auth import hash_password, hash_session_token, new_csrf_token, new_session_token, verify_password
from .models import (
    AuthenticatedUser,
    ExtractRequest,
    ExtractResponse,
    InsightRequest,
    InsightResponse,
    LoginRequest,
    PrioritizeRequest,
    RegisterRequest,
    TaskRecord,
    TaskSyncRequest,
    TextRequest,
    UserProfile,
)

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("tasklens.api")

SESSION_COOKIE = "tasklens_session"
SESSION_SECONDS = 7 * 24 * 60 * 60
DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(32))


@asynccontextmanager
async def lifespan(_: FastAPI):
    database.initialize()
    logger.info("TaskLens SQLite database initialized")
    yield


app = FastAPI(title="TaskLens AI API", version="1.0.0", lifespan=lifespan)
origins = [item.strip() for item in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if item.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)


@app.middleware("http")
async def disable_api_caching(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
    return response


def _session_cookie_options() -> dict[str, object]:
    return {
        "key": SESSION_COOKIE,
        "httponly": True,
        "secure": os.getenv("COOKIE_SECURE", "true").strip().lower() in {"1", "true", "yes"},
        "samesite": "strict",
        "path": "/api",
        "max_age": SESSION_SECONDS,
    }


def _issue_session(response: Response, user_id: str) -> str:
    token = new_session_token()
    csrf_token = new_csrf_token()
    expires_at = (datetime.now(timezone.utc) + timedelta(seconds=SESSION_SECONDS)).isoformat()
    database.create_session(hash_session_token(token), user_id, csrf_token, expires_at)
    response.set_cookie(value=token, **_session_cookie_options())
    return csrf_token


async def authenticated_user(request: Request) -> AuthenticatedUser:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise HTTPException(status_code=401, detail="Please sign in to continue.")
    session = database.find_session(hash_session_token(token))
    if session is None:
        raise HTTPException(status_code=401, detail="Your session has expired. Please sign in again.")
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        csrf = request.headers.get("X-CSRF-Token", "")
        if not csrf or not hmac.compare_digest(csrf, session["csrf_token"]):
            raise HTTPException(status_code=403, detail="Your session security check failed. Refresh and try again.")
    return AuthenticatedUser(
        id=session["user_id"],
        name=session["name"],
        email=session["email"],
        csrf_token=session["csrf_token"],
    )


def _check_rate_limit(request: Request, endpoint: str, limit: int, window_seconds: int) -> None:
    address = request.client.host if request.client else "unknown"
    if not database.consume_rate_limit(endpoint, address, limit, window_seconds):
        raise HTTPException(status_code=429, detail="Too many attempts. Please wait before trying again.")


def _user_profile(user_id: str, name: str, email: str) -> UserProfile:
    return UserProfile(id=user_id, name=name, email=email)


@app.get("/api/health")
async def health() -> dict[str, object]:
    return {"status": "ok", "ai_configured": bool(os.getenv("GEMINI_API_KEY", "").strip())}


@app.post("/api/auth/register", response_model=dict[str, object], status_code=201)
async def register(payload: RegisterRequest, request: Request, response: Response) -> dict[str, object]:
    _check_rate_limit(request, "register", 5, 3600)
    user_id = str(uuid4())
    if not database.create_user(user_id, payload.name, payload.email, hash_password(payload.password)):
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    csrf_token = _issue_session(response, user_id)
    return {"user": _user_profile(user_id, payload.name, payload.email), "csrfToken": csrf_token}


@app.post("/api/auth/login", response_model=dict[str, object])
async def login(payload: LoginRequest, request: Request, response: Response) -> dict[str, object]:
    _check_rate_limit(request, "login", 10, 900)
    user = database.find_user_by_email(payload.email)
    password_hash = user["password_hash"] if user is not None else DUMMY_PASSWORD_HASH
    valid_password = verify_password(payload.password, password_hash)
    if user is None or not valid_password:
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    csrf_token = _issue_session(response, user["id"])
    return {"user": _user_profile(user["id"], user["name"], user["email"]), "csrfToken": csrf_token}


@app.get("/api/auth/session", response_model=dict[str, object])
async def session(user: AuthenticatedUser = Depends(authenticated_user)) -> dict[str, object]:
    return {"user": _user_profile(user.id, user.name, user.email), "csrfToken": user.csrf_token}


@app.post("/api/auth/logout", status_code=204)
async def logout(request: Request, response: Response, user: AuthenticatedUser = Depends(authenticated_user)) -> Response:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        database.delete_session(hash_session_token(token))
    options = _session_cookie_options()
    response.delete_cookie(
        key=SESSION_COOKIE,
        path="/api",
        secure=bool(options["secure"]),
        httponly=True,
        samesite="strict",
    )
    response.status_code = 204
    return response


@app.get("/api/tasks", response_model=list[TaskRecord])
async def get_tasks(user: AuthenticatedUser = Depends(authenticated_user)) -> list[TaskRecord]:
    return database.list_tasks(user.id)


@app.post("/api/tasks", response_model=TaskRecord, status_code=201)
async def create_task(task: TaskRecord, user: AuthenticatedUser = Depends(authenticated_user)) -> TaskRecord:
    try:
        database.put_task(user.id, task)
    except Exception as error:
        logger.exception("Could not save task")
        raise HTTPException(status_code=500, detail="Could not save task.") from error
    return task


@app.post("/api/tasks/sync", response_model=list[TaskRecord])
async def sync_tasks(payload: TaskSyncRequest, user: AuthenticatedUser = Depends(authenticated_user)) -> list[TaskRecord]:
    try:
        return database.put_tasks(user.id, payload.tasks, payload.deletedIds)
    except Exception as error:
        logger.exception("Task synchronization failed")
        raise HTTPException(status_code=500, detail="Task synchronization failed.") from error


@app.put("/api/tasks/{task_id}", response_model=TaskRecord)
async def update_task(task_id: str, task: TaskRecord, user: AuthenticatedUser = Depends(authenticated_user)) -> TaskRecord:
    if task_id != task.id:
        raise HTTPException(status_code=400, detail="Task ID in path and body must match.")
    if not database.get_owned_tasks(user.id, [task_id]):
        raise HTTPException(status_code=404, detail="Task not found.")
    database.put_task(user.id, task)
    return task


@app.delete("/api/tasks/{task_id}", status_code=204)
async def remove_task(task_id: str, user: AuthenticatedUser = Depends(authenticated_user)) -> Response:
    if not database.delete_task(user.id, task_id):
        raise HTTPException(status_code=404, detail="Task not found.")
    return Response(status_code=204)


@app.post("/api/ai/extract-tasks", response_model=ExtractResponse)
async def extract_tasks(payload: ExtractRequest, _: AuthenticatedUser = Depends(authenticated_user)) -> ExtractResponse:
    return await extract(payload)


@app.post("/api/ai/summarize")
async def summarize_text(payload: TextRequest, _: AuthenticatedUser = Depends(authenticated_user)) -> dict[str, str]:
    summary, provider = await summarize(payload.text)
    return {"summary": summary, "provider": provider}


@app.post("/api/ai/prioritize")
async def prioritize_tasks(payload: PrioritizeRequest, user: AuthenticatedUser = Depends(authenticated_user)) -> dict[str, object]:
    records = database.get_owned_tasks(user.id, [task.id for task in payload.tasks])
    if len(records) != len(payload.tasks):
        raise HTTPException(status_code=404, detail="One or more tasks were not found.")
    task_ids, reasoning = prioritize(records)
    return {"taskIds": task_ids, "reasoning": reasoning, "provider": "local"}


@app.post("/api/ai/insights", response_model=InsightResponse)
async def get_productivity_insight(payload: InsightRequest, user: AuthenticatedUser = Depends(authenticated_user)) -> InsightResponse:
    records = database.get_owned_tasks(user.id, [task.id for task in payload.tasks])
    if len(records) != len(payload.tasks):
        raise HTTPException(status_code=404, detail="One or more tasks were not found.")
    insight, provider = await productivity_insight(InsightRequest(tasks=records, timezone=payload.timezone))
    return InsightResponse(insight=insight, provider=provider)
