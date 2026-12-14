import { localDateString, type Category, type ExtractResponse, type Priority, type Task, type TaskSource } from "./types";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

function inferLocalPriority(text: string): Priority | null {
  if (/\b(urgent|immediately|asap|critical)\b/i.test(text)) return "Urgent";
  if (/\bimportant\b|\bhigh\s+priority\b/i.test(text)) return "High";
  if (/\bmedium\s+priority\b/i.test(text)) return "Medium";
  if (/\b(someday|optional|when i can)\b|\blow\s+priority\b/i.test(text)) return "Low";
  return null;
}

function inferLocalDeadline(text: string): Pick<ExtractResponse["tasks"][number], "deadline" | "deadlineExplicit" | "deadlineTimeExplicit" | "clarification"> {
  const lowered = text.toLowerCase();
  const twelveHourTime = /\b(?:at\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(text);
  const twentyFourHourTime = /\b(?:at\s*)?([01]?\d|2[0-3]):([0-5]\d)\b/i.exec(text);
  const hasTime = Boolean(twelveHourTime || twentyFourHourTime);
  const invalidTime = !hasTime && /\b(?:at\s*)?\d{1,2}:\d{2}\b/i.test(text);
  let date: Date | null = null;
  const explicitDate = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (explicitDate) {
    date = new Date(Number(explicitDate[1]), Number(explicitDate[2]) - 1, Number(explicitDate[3]));
    if (localDateString(date) !== explicitDate[0]) date = null;
  } else if (/\b(today|tonight|tomorrow)\b/.test(lowered)) {
    date = new Date();
    if (/\b(tomorrow)\b/.test(lowered)) date.setDate(date.getDate() + 1);
  } else {
    const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    const weekday = /\b(next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.exec(lowered);
    if (weekday) {
      date = new Date();
      let days = (weekdays.indexOf(weekday[2]) - date.getDay() + 7) % 7;
      if (days === 0 || weekday[1]) days += 7;
      date.setDate(date.getDate() + days);
    }
  }
  if (invalidTime) {
    return { deadlineExplicit: false, deadlineTimeExplicit: false, clarification: "The time appears invalid; please confirm the deadline." };
  }
  if (!date) {
    const clarification = /\b(soon|asap|end of day|eod)\b/i.test(text)
      ? "Please specify a calendar date for this deadline."
      : hasTime ? "A time was mentioned without a date; please confirm which day."
        : explicitDate ? "The date appears invalid; please confirm the deadline."
          : undefined;
    return { deadlineExplicit: false, deadlineTimeExplicit: false, ...(clarification ? { clarification } : {}) };
  }
  let hour = 0;
  let minute = 0;
  if (twelveHourTime) {
    const parsedHour = Number(twelveHourTime[1]);
    minute = Number(twelveHourTime[2] ?? "0");
    if (parsedHour < 1 || parsedHour > 12 || minute > 59) {
      return { deadlineExplicit: false, deadlineTimeExplicit: false, clarification: "The time appears invalid; please confirm the deadline." };
    }
    hour = parsedHour % 12 + (twelveHourTime[3].toLowerCase() === "pm" ? 12 : 0);
  } else if (twentyFourHourTime) {
    hour = Number(twentyFourHourTime[1]);
    minute = Number(twentyFourHourTime[2]);
  }
  date.setHours(hour, minute, 0, 0);
  return {
    deadline: `${localDateString(date)}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`,
    deadlineExplicit: true,
    deadlineTimeExplicit: Boolean(twelveHourTime || twentyFourHourTime),
  };
}

async function request<T>(path: string, init?: RequestInit, timeoutMs = 12000): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { detail?: string } | null;
      throw new Error(body?.detail || `TaskLens API request failed (${response.status}).`);
    }
    return await response.json() as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("TaskLens API timed out. Your local tasks remain available.");
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

export const taskApi = {
  health: () => request<{ status: string; ai_configured: boolean }>("/api/health", undefined, 5000),
  listTasks: () => request<Task[]>("/api/tasks", undefined, 8000),
  syncTasks: (tasks: Task[], deletedIds: string[]) => request<Task[]>("/api/tasks/sync", { method: "POST", body: JSON.stringify({ tasks, deletedIds }) }, 15000),
  async extractTasks(text: string, source: TaskSource, timezone: string): Promise<ExtractResponse> {
    try {
      return await request<ExtractResponse>("/api/ai/extract-tasks", { method: "POST", body: JSON.stringify({ text, source, timezone }) }, 25000);
    } catch (error) {
      const action = "(?:i\\s+)?(?:need|have|must|prepare|submit|finish|complete|attend|study|review|send|call|book|write|pay|schedule|start|read|meet|buy|create|update|check|clean|organize|plan)";
      const separator = new RegExp("\\n+|;\\s*|,\\s*(?:and\\s+)?(?=" + action + "\\b)|\\s+and\\s+(?=" + action + "\\b)|(?<=[.!?])\\s+(?=[A-Z0-9])", "i");
      const parts = text.split(separator).map((part) => part.trim().replace(/^[-•*]\s*/, "")).filter((part) => part && new RegExp("\\b" + action + "\\b", "i").test(part));
      const tasks = parts.map((part) => {
        const category: Category = /exam|assignment|homework|study|lecture|essay|class|coding test|quiz/i.test(part) ? "Education"
          : /meeting|call|appointment/i.test(part) ? "Meetings"
            : /doctor|health|exercise|dentist/i.test(part) ? "Health"
              : /work|project|report|presentation|client|submit|interview/i.test(part) ? "Work" : "Other";
        const priority = inferLocalPriority(part);
        const deadline = inferLocalDeadline(part);
        const title = part.replace(/\b(?:due\s+)?(?:by|on|due|for)?\s*(?:next\s+)?(?:today|tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi, "").replace(/\b(?:due\s+)?(?:by|on|due|for)?\s*20\d{2}-\d{2}-\d{2}\b/gi, "").replace(/\b(?:at\s*)?(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)|(?:[01]?\d|2[0-3]):[0-5]\d)\b/gi, "").replace(/^(?:please\s+)?(?:i\s+)?(?:need to|have to|must)\s+/i, "").replace(/\s+/g, " ").trim().slice(0, 240);
        return {
          title: title.charAt(0).toUpperCase() + title.slice(1),
          category,
          priority,
          ...deadline,
          estimatedMinutes: null,
          source,
        };
      });
      return {
        tasks,
        summary: `Found ${tasks.length} possible task${tasks.length === 1 ? "" : "s"} using local rules.`,
        provider: "local",
        warnings: [`The task API couldn't be reached (${error instanceof Error ? error.message : "network error"}); review these local-only suggestions.`],
      };
    }
  },
  summarize: (text: string) => request<{ summary: string; provider: string }>("/api/ai/summarize", { method: "POST", body: JSON.stringify({ text }) }, 25000),
  prioritize: (tasks: Task[]) => request<{ taskIds: string[]; reasoning: string; provider: string }>("/api/ai/prioritize", { method: "POST", body: JSON.stringify({ tasks }) }),
  async productivityInsight(tasks: Task[], timezone: string): Promise<{ insight: string; provider: "gemini" | "local" }> {
    try {
      return await request<{ insight: string; provider: "gemini" | "local" }>("/api/ai/insights", { method: "POST", body: JSON.stringify({ tasks, timezone }) }, 25000);
    } catch (error) {
      const today = localDateString(new Date());
      const completedToday = tasks.filter((task) => task.completed && task.completedAt === today).length;
      const overdue = tasks.filter((task) => !task.completed && task.dueDate && task.dueDate < today).length;
      const open = tasks.filter((task) => !task.completed).length;
      const insight = !tasks.length ? "Start with one small task. Your dashboard will turn your real activity into a clearer picture."
        : overdue ? `You have ${overdue} overdue task${overdue === 1 ? "" : "s"}. Choose one to reschedule or finish before adding more.`
          : completedToday ? `You completed ${completedToday} task${completedToday === 1 ? "" : "s"} today. Protect a focused block for the next important item.`
            : `${open} open task${open === 1 ? "" : "s"} remain. Start with one defined next step.`;
      return { insight, provider: "local" };
    }
  },
};
