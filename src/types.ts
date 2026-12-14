export type Priority = "Low" | "Medium" | "High" | "Urgent";
export type Category = "Education" | "Work" | "Personal" | "Meetings" | "Health" | "Other";
export type TaskSource = "manual" | "ocr" | "voice" | "ai";

export interface Task {
  id: string;
  title: string;
  description?: string;
  category: Category;
  priority: Priority;
  dueDate?: string;
  dueTime?: string;
  completed: boolean;
  completedAt?: string;
  reminderAt?: string;
  estimatedMinutes?: number;
  scheduledStart?: string;
  scheduledEnd?: string;
  dependsOn?: string[];
  source?: TaskSource;
  createdAt: string;
  updatedAt: string;
}

export interface ExtractedTask {
  title: string;
  description?: string;
  category: Category;
  priority: Priority | null;
  deadline?: string;
  deadlineExplicit: boolean;
  deadlineTimeExplicit: boolean;
  estimatedMinutes: number | null;
  source: TaskSource;
  clarification?: string;
}

export interface ExtractResponse {
  tasks: ExtractedTask[];
  summary: string;
  provider: "gemini" | "local";
  warnings: string[];
}

export type Page = "Home" | "Tasks" | "Capture" | "Planner" | "Analytics" | "Settings";

export const categories: Category[] = ["Education", "Work", "Personal", "Meetings", "Health", "Other"];
export const priorities: Priority[] = ["Low", "Medium", "High", "Urgent"];

export function localDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function makeStarterTasks(): Task[] {
  return [];
}
