from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal
import re
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Priority = Literal["Low", "Medium", "High", "Urgent"]
Category = Literal["Education", "Work", "Personal", "Meetings", "Health", "Other"]
Source = Literal["manual", "ocr", "voice", "ai"]


class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=80)
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=12, max_length=128)

    @field_validator("name")
    @classmethod
    def name_must_not_be_blank(cls, value: str) -> str:
        clean = value.strip()
        if not clean:
            raise ValueError("Name must not be blank.")
        return clean

    @field_validator("email")
    @classmethod
    def email_must_be_valid(cls, value: str) -> str:
        clean = value.strip().lower()
        if not re.fullmatch(r"[^@\s]{1,64}@[^@\s.]+(?:\.[^@\s.]+)+", clean):
            raise ValueError("Enter a valid email address.")
        return clean


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def email_must_be_valid(cls, value: str) -> str:
        clean = value.strip().lower()
        if not re.fullmatch(r"[^@\s]{1,64}@[^@\s.]+(?:\.[^@\s.]+)+", clean):
            raise ValueError("Enter a valid email address.")
        return clean


class UserProfile(BaseModel):
    id: str
    name: str
    email: str


class AuthenticatedUser(UserProfile):
    csrf_token: str


class TaskRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=240)
    description: str = Field(default="", max_length=5000)
    category: Category = "Other"
    priority: Priority = "Medium"
    dueDate: str | None = None
    dueTime: str | None = None
    completed: bool = False
    completedAt: str | None = None
    reminderAt: str | None = None
    estimatedMinutes: int | None = Field(default=None, ge=1, le=1440)
    scheduledStart: str | None = None
    scheduledEnd: str | None = None
    dependsOn: list[str] = Field(default_factory=list, max_length=100)
    source: Source = "manual"
    createdAt: str
    updatedAt: str

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        clean = value.strip()
        if not clean:
            raise ValueError("Task title must not be blank.")
        return clean

    @field_validator("dueDate")
    @classmethod
    def due_date_must_be_calendar_date(cls, value: str | None) -> str | None:
        if value is not None:
            from datetime import date
            date.fromisoformat(value)
        return value

    @field_validator("dueTime")
    @classmethod
    def due_time_must_be_hhmm(cls, value: str | None) -> str | None:
        if value is not None:
            from datetime import time
            time.fromisoformat(value)
        return value

    @field_validator("reminderAt", "scheduledStart", "scheduledEnd")
    @classmethod
    def optional_datetime_must_be_valid(cls, value: str | None) -> str | None:
        if value is not None:
            datetime.fromisoformat(value)
        return value

    @field_validator("createdAt", "updatedAt")
    @classmethod
    def timestamp_must_be_valid(cls, value: str) -> str:
        timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if timestamp.tzinfo is None:
            timestamp = timestamp.replace(tzinfo=timezone.utc)
        return timestamp.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")

    @field_validator("dependsOn")
    @classmethod
    def dependencies_must_have_valid_ids(cls, values: list[str]) -> list[str]:
        if any(not value or len(value) > 80 for value in values):
            raise ValueError("Dependency IDs must contain between 1 and 80 characters.")
        return values


class TaskSyncRequest(BaseModel):
    tasks: list[TaskRecord] = Field(max_length=1000)
    deletedIds: list[str] = Field(default_factory=list, max_length=1000)

    @field_validator("deletedIds")
    @classmethod
    def deleted_ids_must_be_valid(cls, values: list[str]) -> list[str]:
        if any(not value or len(value) > 80 for value in values):
            raise ValueError("Deleted task IDs must contain between 1 and 80 characters.")
        return values


class ExtractRequest(BaseModel):
    text: str = Field(min_length=1, max_length=20000)
    source: Literal["ocr", "voice", "manual"] = "manual"
    timezone: str = Field(default="UTC", max_length=100)


class ExtractedTask(BaseModel):
    model_config = ConfigDict(alias_generator=lambda value: value.split("_")[0] + "".join(part.title() for part in value.split("_")[1:]), populate_by_name=True)

    title: str = Field(min_length=1, max_length=240)
    description: str = ""
    category: Category = "Other"
    priority: Priority | None = None
    deadline: datetime | None = None
    deadline_explicit: bool = False
    deadline_time_explicit: bool = False
    estimated_minutes: int | None = Field(default=None, ge=1, le=1440)
    source: Source = "ai"
    clarification: str | None = None

    @field_validator("title")
    @classmethod
    def extracted_title_must_not_be_blank(cls, value: str) -> str:
        clean = value.strip()
        if not clean:
            raise ValueError("Extracted task title must not be blank.")
        return clean

    @model_validator(mode="after")
    def deadline_must_be_explicit(self) -> "ExtractedTask":
        if self.deadline is None or not self.deadline_explicit:
            self.deadline = None
            self.deadline_explicit = False
            self.deadline_time_explicit = False
        return self


class ExtractResponse(BaseModel):
    model_config = ConfigDict(alias_generator=lambda value: value.split("_")[0] + "".join(part.title() for part in value.split("_")[1:]), populate_by_name=True)

    tasks: list[ExtractedTask]
    summary: str
    provider: Literal["gemini", "local"]
    warnings: list[str] = Field(default_factory=list)


class TextRequest(BaseModel):
    text: str = Field(min_length=1, max_length=20000)


class PrioritizeRequest(BaseModel):
    tasks: list[TaskRecord] = Field(max_length=1000)


class InsightRequest(BaseModel):
    tasks: list[TaskRecord] = Field(max_length=1000)
    timezone: str = Field(default="UTC", max_length=100)


class InsightResponse(BaseModel):
    insight: str
    provider: Literal["gemini", "local"]

