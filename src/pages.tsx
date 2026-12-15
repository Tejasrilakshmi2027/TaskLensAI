import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertCircle, ArrowDown, ArrowUpRight, AudioLines, BarChart3, CalendarDays, Camera, Check, CheckCircle2, ChevronDown,
  Clock3, FileImage, FileText, Flame, ImagePlus, Mic, Pencil, Plus, RotateCcw, Sparkles,
  Target, Trash2, Upload, WandSparkles, X,
} from "lucide-react";
import { motion } from "framer-motion";
import { createWorker } from "tesseract.js";
import {
  Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { categories, localDateString, priorities, type Category, type ExtractedTask, type Priority, type Task, type TaskSource } from "./types";
import { taskApi } from "./api";
import { readAccountPreference, writeAccountPreference } from "./storage";

export interface TaskEditorValues {
  title: string;
  description: string;
  category: Category;
  priority: Priority;
  dueDate?: string;
  dueTime?: string;
  reminderAt?: string;
  estimatedMinutes?: number;
  source?: TaskSource;
  dependsOn: string[];
}

function formatExtractedDeadline(deadline: string, timeExplicit: boolean): string {
  const date = timeExplicit ? new Date(deadline) : new Date(`${deadline.slice(0, 10)}T00:00:00`);
  const dateLabel = date.toLocaleDateString();
  return timeExplicit ? `${dateLabel} at ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : dateLabel;
}

function dependencyWouldCycle(candidateId: string, editingId: string | undefined, tasks: Task[], visited = new Set<string>()): boolean {
  if (!editingId || candidateId === editingId) return candidateId === editingId;
  if (visited.has(candidateId)) return false;
  visited.add(candidateId);
  const candidate = tasks.find((task) => task.id === candidateId);
  return Boolean(candidate?.dependsOn?.some((dependencyId) => dependencyId === editingId || dependencyWouldCycle(dependencyId, editingId, tasks, visited)));
}

export function TaskEditor({ onSubmit, onCancel, initialTask, initialTitle = "", submitLabel = "Add task", availableTasks = [] }: { onSubmit: (values: TaskEditorValues) => void; onCancel?: () => void; initialTask?: Task; initialTitle?: string; submitLabel?: string; availableTasks?: Task[] }) {
  const [title, setTitle] = useState(initialTask?.title ?? initialTitle);
  const [description, setDescription] = useState(initialTask?.description ?? "");
  const [category, setCategory] = useState<Category>(initialTask?.category ?? "Other");
  const [priority, setPriority] = useState<Priority>(initialTask?.priority ?? "Medium");
  const [dueDate, setDueDate] = useState(initialTask?.dueDate ?? "");
  const [dueTime, setDueTime] = useState(initialTask?.dueTime ?? "");
  const [reminderAt, setReminderAt] = useState(initialTask?.reminderAt ?? "");
  const [estimatedMinutes, setEstimatedMinutes] = useState(initialTask?.estimatedMinutes ? String(initialTask.estimatedMinutes) : "");
  const [dependsOn, setDependsOn] = useState<string[]>(initialTask?.dependsOn ?? []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    onSubmit({
      title: cleanTitle,
      description: description.trim(),
      category,
      priority,
      ...(dueDate ? { dueDate } : {}),
      ...(dueTime ? { dueTime } : {}),
      ...(reminderAt ? { reminderAt } : {}),
      ...(estimatedMinutes ? { estimatedMinutes: Number(estimatedMinutes) } : {}),
      dependsOn,
    });
  };
  const dependencyOptions = availableTasks.filter((task) => !task.completed && task.id !== initialTask?.id && !dependencyWouldCycle(task.id, initialTask?.id, availableTasks));

  return (
    <form className="task-editor" onSubmit={submit}>
      <label className="field-label">What needs doing?<input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Send the project proposal" maxLength={140} required /></label>
      <label className="field-label">Notes <span className="optional-label">optional</span><textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Add a little context..." maxLength={2000} rows={2} /></label>
      <div className="form-two-col">
        <label className="field-label">Category<select value={category} onChange={(event) => setCategory(event.target.value as Category)}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label className="field-label">Priority<select value={priority} onChange={(event) => setPriority(event.target.value as Priority)}>{priorities.map((item) => <option key={item}>{item}</option>)}</select></label>
      </div>
      <div className="form-two-col">
        <label className="field-label">Due date <span className="optional-label">optional</span><input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>
        <label className="field-label">Time <span className="optional-label">optional</span><input type="time" value={dueTime} onChange={(event) => setDueTime(event.target.value)} /></label>
      </div>
      <div className="form-two-col">
        <label className="field-label">Reminder <span className="optional-label">optional</span><input type="datetime-local" value={reminderAt} onChange={(event) => setReminderAt(event.target.value)} /></label>
        <label className="field-label">Estimated minutes <span className="optional-label">optional</span><input type="number" min="1" max="1440" step="5" value={estimatedMinutes} onChange={(event) => setEstimatedMinutes(event.target.value)} placeholder="Optional" /></label>
      </div>
      {dependencyOptions.length > 0 && <fieldset className="dependency-field"><legend>Blocked by <span className="optional-label">optional</span></legend><div className="dependency-options">{dependencyOptions.map((task) => <label key={task.id}><input type="checkbox" checked={dependsOn.includes(task.id)} onChange={(event) => setDependsOn((current) => event.target.checked ? [...current, task.id] : current.filter((id) => id !== task.id))} /><span>{task.title}</span></label>)}</div></fieldset>}
      <div className="form-actions"><button type="button" className="button-quiet" onClick={onCancel}>Cancel</button><button type="submit" className="button-primary" disabled={!title.trim()}><Plus size={16} /> {submitLabel}</button></div>
    </form>
  );
}

function PageTitle({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return <div className="page-title-row"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="page-description">{description}</p></div>{action}</div>;
}

function TaskCard({ task, onToggle, onDelete, onEdit }: { task: Task; onToggle: (id: string) => void; onDelete?: (id: string) => void; onEdit?: (task: Task) => void }) {
  const isOverdue = Boolean(!task.completed && task.dueDate && task.dueDate < localDateString(new Date()));
  const dueText = isOverdue ? "Overdue" : !task.dueDate ? "No deadline" : task.dueDate === localDateString(new Date()) ? "Today" : new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date(`${task.dueDate}T12:00:00`));
  return (
    <article className={`task-card ${task.completed ? "task-card-done" : ""}`}>
      <button className={`task-check task-card-check ${task.completed ? "checked" : ""}`} onClick={() => onToggle(task.id)} aria-label={task.completed ? "Mark incomplete" : "Complete task"}>{task.completed && <Check size={13} />}</button>
      <div className="task-card-main"><div className="task-card-title-row"><h3>{task.title}</h3><span className={`priority-pill priority-${task.priority.toLowerCase()}`}>{task.priority}</span></div>{task.description && <p className="task-card-description">{task.description}</p>}<div className="task-card-meta"><span className={`category-tag category-${task.category.toLowerCase()}`}>{task.category}</span><span className={`due-indicator ${isOverdue ? "due-overdue" : ""}`}><Clock3 size={13} />{dueText}{task.dueTime ? ` · ${task.dueTime}` : ""}</span>{task.estimatedMinutes && <span className="due-indicator">{task.estimatedMinutes} min</span>}</div></div>
      {onEdit && <button className="icon-button edit-task" aria-label="Edit task" onClick={() => onEdit(task)}><Pencil size={15} /></button>}
      {onDelete && <button className="icon-button delete-task" aria-label="Delete task" onClick={() => onDelete(task.id)}><Trash2 size={16} /></button>}
    </article>
  );
}

export function TasksPage({ tasks, onToggle, onNewTask, onDeleteTask, onEditTask, focusSearch }: { tasks: Task[]; onToggle: (id: string) => void; onNewTask: () => void; onDeleteTask: (id: string) => void; onEditTask: (task: Task) => void; focusSearch: boolean }) {
  const [filter, setFilter] = useState("All tasks");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"date" | "priority" | "created">("date");
  const searchInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusSearch) searchInputRef.current?.focus();
  }, [focusSearch]);
  const filtered = useMemo(() => {
    const matches = tasks.filter((task) => {
      const filterMatch = filter === "All tasks" || (filter === "Completed" ? task.completed : filter === "Overdue" ? !task.completed && Boolean(task.dueDate && task.dueDate < localDateString(new Date())) : task.category === filter);
      const searchText = `${task.title} ${task.description ?? ""}`.toLowerCase();
      return filterMatch && searchText.includes(query.toLowerCase().trim());
    });
    const priorityRank: Record<Priority, number> = { Urgent: 0, High: 1, Medium: 2, Low: 3 };
    return matches.sort((a, b) => sort === "date" ? (a.dueDate ?? "9999-12-31").localeCompare(b.dueDate ?? "9999-12-31") : sort === "priority" ? priorityRank[a.priority] - priorityRank[b.priority] : b.createdAt.localeCompare(a.createdAt));
  }, [tasks, filter, query, sort]);
  return (
    <div className="standard-page">
      <PageTitle eyebrow="YOUR PERSONAL WORKSPACE" title="My tasks" description="Everything on your plate, thoughtfully organized." action={<button className="button-primary" onClick={onNewTask}><Plus size={16} /> New task</button>} />
      <div className="task-page-summary"><div><span className="summary-icon"><ListCheckIcon /></span><span><strong>{tasks.filter((task) => !task.completed).length}</strong> open</span></div><span className="summary-divider" /><div><span className="summary-icon summary-icon-green"><CheckCircle2 size={16} /></span><span><strong>{tasks.filter((task) => task.completed).length}</strong> completed</span></div><span className="summary-divider" /><div><span className="summary-icon summary-icon-orange"><Flame size={15} /></span><span><strong>{tasks.filter((task) => !task.completed && task.dueDate && task.dueDate < localDateString(new Date())).length}</strong> overdue</span></div></div>
      <div className="task-toolbar"><div className="task-filters">{["All tasks", ...categories, "Overdue", "Completed"].map((item) => <button key={item} className={`filter-chip ${filter === item ? "selected" : ""}`} onClick={() => setFilter(item)}>{item}{item === "All tasks" && <span>{tasks.length}</span>}</button>)}</div><div className="task-search-sort"><label className="task-search"><SearchIcon /><input ref={searchInputRef} aria-label="Search tasks" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a task..." />{query && <button onClick={() => setQuery("")} aria-label="Clear search"><X size={14} /></button>}</label><button className="sort-button" onClick={() => setSort((current) => current === "date" ? "priority" : current === "priority" ? "created" : "date")}><ArrowDown size={14} /> {sort === "date" ? "Due date" : sort === "priority" ? "Priority" : "Created"}</button></div></div>
      <div className="task-list-heading"><span>{filter === "All tasks" ? "ALL TASKS" : filter.toUpperCase()} <i>{filtered.length}</i></span><span>STATUS</span></div>
      <div className="task-card-list">{filtered.map((task, index) => <motion.div key={task.id} initial={{ opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.025 }}><TaskCard task={task} onToggle={onToggle} onDelete={onDeleteTask} onEdit={onEditTask} /></motion.div>)}
        {filtered.length === 0 && <div className="empty-panel"><span className="empty-icon"><SearchIcon /></span><strong>{query ? "No tasks match that search" : "Nothing here just yet"}</strong><p>{query ? "Try a different keyword or clear your search." : filter === "Completed" ? "Completed tasks will find a home here." : "Create your first task and make some progress."}</p>{!query && filter !== "Completed" && <button className="button-primary" onClick={onNewTask}><Plus size={15} /> Add a task</button>}</div>}
      </div>
      {filtered.length > 0 && <p className="task-footer-note"><Sparkles size={14} /> Your tasks are saved on this device.</p>}
    </div>
  );
}

function ListCheckIcon() {
  return <CheckCircle2 size={16} />;
}
function SearchIcon() {
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>;
}

type CaptureMode = "camera" | "voice" | "upload";
interface SpeechRecognitionAlternativeLike { transcript: string }
interface SpeechRecognitionResultLike { isFinal: boolean; length: number; [index: number]: SpeechRecognitionAlternativeLike }
interface SpeechRecognitionResultEventLike extends Event { resultIndex: number; results: ArrayLike<SpeechRecognitionResultLike> }
interface SpeechRecognitionErrorEventLike extends Event { error: string }
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
interface SpeechRecognitionWindow extends Window {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
}

const MAX_CAPTURE_IMAGE_BYTES = 15 * 1024 * 1024;
const isValidClock = (value: string) => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return Boolean(match && Number(match[1]) < 24 && Number(match[2]) < 60);
};
const readClockPreference = (key: string, fallback: string) => {
  const value = readAccountPreference(key.replace("tasklens.", ""));
  return value && isValidClock(value) ? value : fallback;
};

export function CapturePage({ onCreateTasks }: { onCreateTasks: (values: TaskEditorValues[]) => void }) {
  const [mode, setMode] = useState<CaptureMode | null>(null);
  const [captureError, setCaptureError] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [imageName, setImageName] = useState("");
  const [cameraOn, setCameraOn] = useState(false);
  const [ocrText, setOcrText] = useState("");
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [voiceText, setVoiceText] = useState("");
  const [interimText, setInterimText] = useState("");
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [suggestions, setSuggestions] = useState<ExtractedTask[]>([]);
  const [selectedSuggestions, setSelectedSuggestions] = useState<Set<number>>(new Set());
  const [aiProvider, setAiProvider] = useState<"gemini" | "local" | "">("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [processing, setProcessing] = useState(false);
  const cameraRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraRequestRef = useRef(0);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    cameraRequestRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    recognitionRef.current?.abort();
    if (imageUrl) URL.revokeObjectURL(imageUrl);
  }, [imageUrl]);
  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordingSeconds((seconds) => seconds + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);
  useEffect(() => {
    if (cameraRef.current && streamRef.current) cameraRef.current.srcObject = streamRef.current;
  }, [cameraOn, mode]);

  const stopCamera = () => {
    cameraRequestRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraOn(false);
  };
  const clearSuggestions = () => {
    setSuggestions([]);
    setSelectedSuggestions(new Set());
    setWarnings([]);
    setAiProvider("");
  };
  const chooseMode = (next: CaptureMode) => {
    stopCamera();
    recognitionRef.current?.abort();
    setRecording(false);
    setCaptureError("");
    setMode(next);
  };
  const startCamera = async () => {
    setCaptureError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCaptureError("Camera access isn't available here. Open TaskLens in a secure browser context and try again.");
      return;
    }
    const requestId = cameraRequestRef.current + 1;
    cameraRequestRef.current = requestId;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (cameraRequestRef.current !== requestId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      setCameraOn(true);
    } catch (error) {
      setCaptureError(error instanceof Error && error.name === "NotAllowedError" ? "Camera permission was denied. Allow camera access in your browser settings, then try again." : "Couldn't start your camera. Check that it's connected and not being used by another app.");
    }
  };
  const acceptImage = (url: string, name: string) => {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    setImageUrl(url);
    setImageName(name);
    setOcrText("");
    setOcrProgress(0);
    clearSuggestions();
    setMode("upload");
  };
  const takePhoto = () => {
    const video = cameraRef.current;
    if (!video || !video.videoWidth) {
      setCaptureError("The camera is still warming up. Try again in a moment.");
      return;
    }
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 2000 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) {
      setCaptureError("We couldn't prepare that photo. Please try again.");
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        setCaptureError("We couldn't save that photo. Please try again.");
        return;
      }
      acceptImage(URL.createObjectURL(blob), `TaskLens scan ${new Date().toLocaleTimeString()}.jpg`);
    }, "image/jpeg", 0.92);
    stopCamera();
  };
  const selectImage = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setCaptureError("Please choose an image file such as JPG, PNG, or WEBP.");
      return;
    }
    if (file.size > MAX_CAPTURE_IMAGE_BYTES) {
      setCaptureError("That image is larger than 15 MB. Choose a smaller image to keep capture fast on mobile.");
      return;
    }
    setCaptureError("");
    acceptImage(URL.createObjectURL(file), file.name);
  };
  const clearImage = () => {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    setImageUrl("");
    setImageName("");
    setOcrText("");
    clearSuggestions();
    if (uploadRef.current) uploadRef.current.value = "";
  };
  const recognizeImage = async () => {
    if (!imageUrl) return;
    setCaptureError("");
    setOcrBusy(true);
    setOcrProgress(0);
    try {
      const worker = await createWorker("eng", 1, { logger: (event) => { if (event.status === "recognizing text") setOcrProgress(Math.round(event.progress * 100)); } });
      try {
        const result = await worker.recognize(imageUrl);
        const text = result.data.text.trim();
        if (!text) setCaptureError("No readable text was found. Try a sharper, well-lit image or type the text below.");
        setOcrText(text);
      } finally {
        await worker.terminate();
      }
    } catch (error) {
      console.error("TaskLens OCR failed.", error);
      setCaptureError("Text recognition couldn't start or finish. Check your connection to load the OCR engine, then retry or type the text manually.");
    } finally {
      setOcrBusy(false);
    }
  };
  const extractTasks = async (text: string, source: TaskSource) => {
    if (!text.trim()) {
      setCaptureError("Add or recognize some text first.");
      return;
    }
    setCaptureError("");
    setProcessing(true);
    clearSuggestions();
    try {
      const result = await taskApi.extractTasks(text, source, Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
      setSuggestions(result.tasks);
      setSelectedSuggestions(new Set());
      setAiProvider(result.provider);
      setWarnings(result.warnings);
      if (!result.tasks.length) setCaptureError("No actionable tasks were found. Edit the text and try again.");
    } catch (error) {
      setCaptureError(error instanceof Error ? error.message : "Task extraction failed. Check your connection and try again.");
    } finally {
      setProcessing(false);
    }
  };
  const startSpeech = () => {
    setCaptureError("");
    const Speech = (window as SpeechRecognitionWindow).SpeechRecognition ?? (window as SpeechRecognitionWindow).webkitSpeechRecognition;
    if (!Speech) {
      setCaptureError("Speech recognition isn't supported by this browser. Type or paste your note below instead.");
      return;
    }
    const recognition = new Speech();
    recognition.lang = navigator.language.startsWith("en") ? navigator.language : "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      let finalText = "";
      let interim = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalText += result[0].transcript;
        else interim += result[0].transcript;
      }
      if (finalText) setVoiceText((current) => `${current}${current.trim() ? " " : ""}${finalText.trim()}`);
      setInterimText(interim);
    };
    recognition.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") setCaptureError("Microphone permission was denied. Allow microphone access in browser settings and try again.");
      else if (event.error !== "no-speech" && event.error !== "aborted") setCaptureError(`Speech recognition stopped: ${event.error}. You can continue by typing below.`);
      setRecording(false);
    };
    recognition.onend = () => {
      setRecording(false);
      setInterimText("");
    };
    recognitionRef.current = recognition;
    setRecordingSeconds(0);
    setRecording(true);
    try {
      recognition.start();
    } catch (error) {
      setRecording(false);
      setCaptureError(error instanceof Error ? error.message : "Couldn't start speech recognition.");
    }
  };
  const stopSpeech = () => {
    recognitionRef.current?.stop();
    setRecording(false);
  };
  const formatSeconds = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  const confirmSelected = () => {
    const tasksToSave: TaskEditorValues[] = [];
    for (const index of selectedSuggestions) {
      const suggestion = suggestions[index];
      if (!suggestion?.title.trim() || !suggestion.priority) continue;
      const deadline = suggestion.deadline;
      tasksToSave.push({
        title: suggestion.title,
        description: suggestion.description ?? "",
        category: suggestion.category,
        priority: suggestion.priority,
        ...(deadline ? { dueDate: deadline.slice(0, 10), ...(suggestion.deadlineTimeExplicit ? { dueTime: deadline.slice(11, 16) } : {}) } : {}),
        ...(suggestion.estimatedMinutes ? { estimatedMinutes: suggestion.estimatedMinutes } : {}),
        source: suggestion.source,
        dependsOn: [],
      });
    }
    if (tasksToSave.length) onCreateTasks(tasksToSave);
    setSelectedSuggestions(new Set());
    setSuggestions([]);
    setCaptureError("");
  };
  const updateSuggestion = (index: number, update: Partial<ExtractedTask>) => {
    setSuggestions((current) => current.map((suggestion, itemIndex) => itemIndex === index ? { ...suggestion, ...update } : suggestion));
  };
  const updateSuggestionDate = (index: number, date: string) => {
    const suggestion = suggestions[index];
    if (!suggestion) return;
    const time = suggestion.deadlineTimeExplicit ? suggestion.deadline?.slice(11, 16) : undefined;
    updateSuggestion(index, {
      deadline: date ? `${date}T${time || "00:00"}:00` : undefined,
      deadlineExplicit: Boolean(date),
      deadlineTimeExplicit: Boolean(date && time),
    });
  };
  const updateSuggestionTime = (index: number, time: string) => {
    const suggestion = suggestions[index];
    if (!suggestion?.deadline) return;
    updateSuggestion(index, {
      deadline: `${suggestion.deadline.slice(0, 10)}T${time || "00:00"}:00`,
      deadlineTimeExplicit: Boolean(time),
    });
  };
  const updateSuggestionEstimate = (index: number, value: string) => {
    if (!value) {
      updateSuggestion(index, { estimatedMinutes: null });
      return;
    }
    const minutes = Number(value);
    if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440) {
      updateSuggestion(index, { estimatedMinutes: minutes });
    }
  };
  const toggleSuggestion = (index: number) => setSelectedSuggestions((current) => {
    const next = new Set(current);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    return next;
  });
  const selectedSuggestionsNeedPriority = [...selectedSuggestions].some((index) => !suggestions[index]?.priority);
  const selectedSuggestionsNeedTitle = [...selectedSuggestions].some((index) => !suggestions[index]?.title.trim());
  const suggestionsPanel = suggestions.length > 0 && <div className="suggestion-review">
    <div className="suggestion-heading"><div><span className="eyebrow">REVIEW BEFORE SAVING</span><strong>{suggestions.length} task{suggestions.length === 1 ? "" : "s"} suggested</strong></div><span className={`provider-badge provider-${aiProvider}`}>{aiProvider === "gemini" ? "Gemini" : "Local rules"}</span></div>
    {warnings.map((warning) => <p className="capture-hint" key={warning}>{warning}</p>)}
    {suggestions.map((suggestion, index) => <div className="suggestion-row" key={`${suggestion.title}-${index}`}>
      <input type="checkbox" aria-label={`Select ${suggestion.title}`} checked={selectedSuggestions.has(index)} onChange={() => toggleSuggestion(index)} />
      <div className="suggestion-content">
        <input className="suggestion-title" aria-label={`Task title ${index + 1}`} value={suggestion.title} maxLength={240} onChange={(event) => updateSuggestion(index, { title: event.target.value })} />
        <small>{suggestion.category} · {suggestion.priority ?? "Priority needed"} · {suggestion.estimatedMinutes ? `${suggestion.estimatedMinutes} min` : "duration needed"}{suggestion.deadline ? ` · ${formatExtractedDeadline(suggestion.deadline, suggestion.deadlineTimeExplicit)}` : " · no deadline"}{suggestion.clarification ? ` · ${suggestion.clarification}` : ""}</small>
        <details className="suggestion-edit"><summary>Edit task details</summary>
          <label>Category<select value={suggestion.category} onChange={(event) => updateSuggestion(index, { category: event.target.value as Category })}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
          <label>Priority<select value={suggestion.priority ?? ""} onChange={(event) => updateSuggestion(index, { priority: (event.target.value || null) as Priority | null })}><option value="">Choose priority…</option>{priorities.map((priority) => <option key={priority}>{priority}</option>)}</select></label>
          <label>Due date<input type="date" value={suggestion.deadline?.slice(0, 10) ?? ""} onChange={(event) => updateSuggestionDate(index, event.target.value)} /></label>
          <label>Time<input type="time" value={suggestion.deadlineTimeExplicit ? suggestion.deadline?.slice(11, 16) ?? "" : ""} disabled={!suggestion.deadline} onChange={(event) => updateSuggestionTime(index, event.target.value)} /></label>
          <label>Estimated minutes<input type="number" min="1" max="1440" step="5" value={suggestion.estimatedMinutes ?? ""} onChange={(event) => updateSuggestionEstimate(index, event.target.value)} /></label>
          <label className="suggestion-description">Notes<textarea value={suggestion.description ?? ""} maxLength={5000} rows={2} onChange={(event) => updateSuggestion(index, { description: event.target.value })} /></label>
        </details>
      </div>
    </div>)}
    {selectedSuggestionsNeedPriority && <p className="capture-hint">Choose a priority for each selected task before saving.</p>}
    {selectedSuggestionsNeedTitle && <p className="capture-hint">Add a title to each selected task before saving.</p>}
    <div className="capture-panel-actions"><button className="button-quiet" onClick={() => setSuggestions([])}>Discard suggestions</button><button className="button-primary" disabled={selectedSuggestions.size === 0 || selectedSuggestionsNeedPriority || selectedSuggestionsNeedTitle} onClick={confirmSelected}><Check size={15} /> Save {selectedSuggestions.size || ""} selected</button></div>
  </div>;

  return (
    <div className="standard-page capture-page">
      <PageTitle eyebrow="IDEAS, MEET ACTION" title="Smart capture" description="A passing thought, a page of notes, a voice memo. Start wherever you are." />
      <div className="capture-layout">
        <div className="capture-options">
          <button className={`capture-option capture-option-camera ${mode === "camera" ? "capture-option-selected" : ""}`} onClick={() => chooseMode("camera")}><span className="capture-option-icon"><Camera size={21} /></span><span className="capture-option-copy"><strong>Scan with camera</strong><small>Capture notes, sketches, or a whiteboard</small></span><ArrowUpRight size={17} className="capture-option-arrow" /></button>
          <button className={`capture-option capture-option-voice ${mode === "voice" ? "capture-option-selected" : ""}`} onClick={() => chooseMode("voice")}><span className="capture-option-icon"><Mic size={21} /></span><span className="capture-option-copy"><strong>Speak or type a note</strong><small>Turn a thought into reviewed tasks</small></span><ArrowUpRight size={17} className="capture-option-arrow" /></button>
          <button className={`capture-option capture-option-upload ${mode === "upload" ? "capture-option-selected" : ""}`} onClick={() => { setCaptureError(""); uploadRef.current?.click(); }}><span className="capture-option-icon"><ImagePlus size={21} /></span><span className="capture-option-copy"><strong>Upload an image</strong><small>Add a screenshot, document, or photo</small></span><ArrowUpRight size={17} className="capture-option-arrow" /></button>
          <input ref={uploadRef} type="file" accept="image/*" className="visually-hidden" onChange={(event) => selectImage(event.target.files?.[0])} />
          <div className="capture-privacy"><span className="privacy-lock">⌑</span><p>Image OCR runs in your browser. Text is sent to your configured TaskLens API when you request task suggestions.</p></div>
        </div>
        <div className="capture-workspace">
          {!mode && <div className="capture-welcome"><div className="capture-welcome-art"><div className="capture-art-paper"><span /><span /><span /></div><div className="capture-art-sparkle"><Sparkles size={19} /></div><div className="capture-art-lens"><Target size={26} /></div></div><span className="eyebrow">YOUR THOUGHTS, SAFELY CAUGHT</span><h2>Start with what<br />you have.</h2><p>Choose a capture method to give your ideas somewhere to land.</p><div className="capture-supported"><span><Camera size={14} /> Photos</span><i /><span><Mic size={14} /> Speech</span><i /><span><FileText size={14} /> Notes</span></div></div>}
          {mode === "camera" && <div className="capture-active-panel"><div className="capture-panel-heading"><div><span className="eyebrow">CAMERA SCAN</span><h2>Point and capture</h2></div><button className="icon-button" onClick={() => { stopCamera(); setMode(null); }} aria-label="Close camera"><X size={18} /></button></div><div className={`camera-preview ${cameraOn ? "camera-live" : ""}`}>{cameraOn ? <video ref={cameraRef} autoPlay playsInline muted /> : <div className="camera-placeholder"><Camera size={28} /><span>Your camera preview will appear here</span></div>}{cameraOn && <div className="camera-live-badge"><i /> LIVE</div>}</div>{captureError && <p className="inline-error"><AlertCircle size={15} />{captureError}</p>}<div className="capture-panel-actions">{cameraOn ? <><button className="button-quiet" onClick={stopCamera}>Stop camera</button><button className="button-primary" onClick={takePhoto}><Camera size={16} /> Take photo</button></> : <button className="button-primary" onClick={startCamera}><Camera size={16} /> Start camera</button>}</div><p className="capture-hint">Camera permission is requested only after you press Start camera. Rear camera is preferred when available.</p></div>}
          {mode === "voice" && <div className="capture-active-panel voice-panel"><div className="capture-panel-heading"><div><span className="eyebrow">VOICE TO TASKS</span><h2>Say it, then review it.</h2></div><button className="icon-button" onClick={() => { recognitionRef.current?.abort(); setRecording(false); setMode(null); }} aria-label="Close voice capture"><X size={18} /></button></div><div className={`voice-recorder ${recording ? "voice-recording" : ""}`}><div className="voice-orb"><AudioLines size={25} /></div><span className="voice-timer">{formatSeconds(recordingSeconds)}</span><div className="voice-wave">{Array.from({ length: 28 }, (_, index) => <i key={index} style={{ height: `${8 + ((index * 17 + 3) % 26)}px` }} />)}</div></div><div className="capture-panel-actions">{recording ? <><button className="button-quiet" onClick={() => { recognitionRef.current?.abort(); setRecording(false); setInterimText(""); }}>Cancel</button><button className="button-recording" onClick={stopSpeech}><span /> Stop listening</button></> : <button className="button-primary" onClick={startSpeech}><Mic size={16} /> Start voice input</button>}</div><label className="field-label capture-transcript-label">Edit your transcription or type instead<textarea value={`${voiceText}${interimText ? `${voiceText.trim() ? " " : ""}${interimText}` : ""}`} onChange={(event) => { setVoiceText(event.target.value); setInterimText(""); }} placeholder="For example: Finish my biology assignment by Friday..." rows={4} maxLength={20000} /></label>{captureError && <p className="inline-error"><AlertCircle size={15} />{captureError}</p>}<div className="capture-panel-actions"><button className="button-primary" disabled={processing || !voiceText.trim()} onClick={() => void extractTasks(voiceText, "voice")}>{processing ? "Finding tasks…" : <><Sparkles size={15} /> Find tasks to review</>}</button></div>{suggestionsPanel}<p className="capture-hint">Speech recognition depends on browser support and may use your browser vendor's recognition service. Manual text input always remains available.</p></div>}
          {mode === "upload" && <div className="capture-active-panel upload-panel"><div className="capture-panel-heading"><div><span className="eyebrow">IMAGE CAPTURE</span><h2>{imageUrl ? "Review recognized text" : "Add an image"}</h2></div><button className="icon-button" onClick={() => { clearImage(); setMode(null); }} aria-label="Close image"><X size={18} /></button></div>{imageUrl ? <div className="image-review"><img src={imageUrl} alt="Selected capture" /><div className="image-review-info"><span className="file-image-icon"><FileImage size={16} /></span><span><strong>{imageName}</strong><small>OCR text can be edited before task extraction</small></span><button className="icon-button" onClick={clearImage} aria-label="Remove image"><Trash2 size={15} /></button></div></div> : <button className="upload-dropzone" onClick={() => uploadRef.current?.click()}><span><Upload size={19} /></span><strong>Choose an image to upload</strong><small>JPG, PNG, or WEBP · processed in your browser</small></button>}{imageUrl && <><div className="capture-panel-actions"><button className="button-quiet" disabled={ocrBusy} onClick={() => uploadRef.current?.click()}>Choose another</button><button className="button-primary" disabled={ocrBusy} onClick={() => void recognizeImage()}><FileText size={15} />{ocrBusy ? `Recognizing ${ocrProgress}%` : "Extract text"}</button></div><label className="field-label capture-transcript-label">Recognized text — review and edit before continuing<textarea value={ocrText} onChange={(event) => setOcrText(event.target.value)} placeholder="Recognized text will appear here. You can also type or paste it." rows={5} maxLength={20000} /></label><div className="capture-panel-actions"><button className="button-primary" disabled={processing || !ocrText.trim()} onClick={() => void extractTasks(ocrText, "ocr")}>{processing ? "Finding tasks…" : <><Sparkles size={15} /> Generate tasks to review</>}</button></div>{suggestionsPanel}</>}{captureError && <p className="inline-error"><AlertCircle size={15} />{captureError}</p>}</div>}
        </div>
      </div>
      <div className="capture-bottom-note"><span className="bottom-note-spark"><Sparkles size={15} /></span><p><strong>Nothing is saved without your review.</strong> OCR and task suggestions are editable; confirm only the tasks you want.</p></div>
    </div>
  );
}

interface ScheduleUpdate {
  id: string;
  scheduledStart: string;
  scheduledEnd: string;
}
export interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}
function parseClock(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}
function toLocalDateTime(date: string, minutes: number) {
  const hours = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${date}T${String(hours).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
function formatTime(hour: number) {
  const normalized = ((hour % 24) + 24) % 24;
  const h = Math.floor(normalized);
  const minutes = Math.round((normalized - h) * 60);
  const period = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${String(minutes).padStart(2, "0")} ${period}`;
}

export function PlannerPage({ tasks, onToggle, onEditTask, onScheduleTasks }: { tasks: Task[]; onToggle: (id: string) => void; onEditTask: (task: Task) => void; onScheduleTasks: (updates: ScheduleUpdate[]) => void }) {
  const [generated, setGenerated] = useState(false);
  const [plannerWarning, setPlannerWarning] = useState("");
  const today = localDateString(new Date());
  const workStart = readClockPreference("tasklens.workdayStart", "09:00");
  const workEnd = readClockPreference("tasklens.workdayEnd", "17:00");
  const todayTasks = tasks.filter((task) => !task.completed && Boolean(task.dueDate && task.dueDate <= today));
  const startMinute = parseClock(workStart);
  const endMinute = parseClock(workEnd);
  const now = new Date();
  const nowMinute = now.getHours() * 60 + now.getMinutes();
  const availableStart = Math.max(startMinute, nowMinute);
  const blocks = useMemo(() => tasks.filter((task) => !task.completed && task.scheduledStart?.startsWith(today) && task.estimatedMinutes).map((task) => ({
    task,
    start: parseClock(task.scheduledStart!.slice(11, 16)),
    duration: (task.estimatedMinutes ?? 0) / 60,
  })).sort((a, b) => a.start - b.start), [tasks, today]);
  const lunchMinutes = Math.max(0, Math.min(endMinute, 13 * 60) - Math.max(availableStart, 12 * 60));
  const scheduledMinutes = blocks.reduce((sum, block) => sum + Math.max(0, block.start + block.duration * 60 - Math.max(block.start, availableStart)), 0);
  const freeTimeMinutes = Math.max(0, endMinute - availableStart - lunchMinutes - scheduledMinutes);
  const generate = () => {
    setPlannerWarning("");
    if (endMinute <= startMinute) {
      setPlannerWarning("Your working-day end must be later than its start. Adjust the hours in Settings.");
      return;
    }
    const rank: Record<Priority, number> = { Urgent: 0, High: 1, Medium: 2, Low: 3 };
    const existing = blocks.map((block) => ({ start: block.start, end: block.start + block.duration * 60 }));
    const blocked = [...existing];
    if (startMinute < 13 * 60 && endMinute > 12 * 60) blocked.push({ start: 12 * 60, end: 13 * 60 });
    const pending = todayTasks.filter((task) => !task.scheduledStart?.startsWith(today)).sort((a, b) =>
      rank[a.priority] - rank[b.priority] || (a.dueDate ?? "9999-12-31").localeCompare(b.dueDate ?? "9999-12-31") || a.title.localeCompare(b.title));
    const pendingIds = new Set(pending.map((task) => task.id));
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const cycleIds = new Set<string>();
    const ordered: Task[] = [];
    const visit = (task: Task) => {
      if (visited.has(task.id)) return;
      if (visiting.has(task.id)) {
        visiting.forEach((id) => cycleIds.add(id));
        return;
      }
      visiting.add(task.id);
      for (const dependencyId of task.dependsOn ?? []) {
        const dependency = tasks.find((item) => item.id === dependencyId);
        if (dependency && !dependency.completed && pendingIds.has(dependency.id)) visit(dependency);
      }
      visiting.delete(task.id);
      visited.add(task.id);
      ordered.push(task);
    };
    pending.forEach(visit);
    const missingEstimates = pending.filter((task) => !task.estimatedMinutes);
    const updates: ScheduleUpdate[] = [];
    const finishById = new Map<string, number>();
    for (const task of tasks) {
      if (!task.completed && task.scheduledEnd?.startsWith(today)) finishById.set(task.id, parseClock(task.scheduledEnd.slice(11, 16)));
    }
    const dependencyBlocked = new Set<string>();
    for (const task of ordered.filter((item) => !cycleIds.has(item.id))) {
      let earliestStart = availableStart;
      for (const dependencyId of task.dependsOn ?? []) {
        const dependency = tasks.find((item) => item.id === dependencyId);
        if (!dependency) {
          dependencyBlocked.add(task.id);
          continue;
        }
        if (dependency.completed) continue;
        const dependencyFinish = finishById.get(dependencyId);
        if (!dependencyFinish) dependencyBlocked.add(task.id);
        else earliestStart = Math.max(earliestStart, dependencyFinish);
      }
      if (dependencyBlocked.has(task.id) || !task.estimatedMinutes) continue;
      const duration = task.estimatedMinutes!;
      let candidate = earliestStart;
      const reservations = [...blocked].sort((a, b) => a.start - b.start);
      let placed = false;
      while (candidate + duration <= endMinute) {
        if (candidate < 13 * 60 && candidate + duration > 12 * 60) {
          candidate = 13 * 60;
          continue;
        }
        const collision = reservations.find((slot) => candidate < slot.end && candidate + duration > slot.start);
        if (collision) {
          candidate = collision.end;
          continue;
        }
        updates.push({ id: task.id, scheduledStart: toLocalDateTime(today, candidate), scheduledEnd: toLocalDateTime(today, candidate + duration) });
        blocked.push({ start: candidate, end: candidate + duration });
        finishById.set(task.id, candidate + duration);
        placed = true;
        break;
      }
      if (!placed) missingEstimates.push(task);
    }
    if (updates.length) onScheduleTasks(updates);
    setGenerated(true);
    const warning = [];
    if (missingEstimates.length) warning.push(`${missingEstimates.length} task${missingEstimates.length === 1 ? "" : "s"} need duration estimates or don't fit in your remaining work hours. Add a duration or adjust your workday.`);
    if (dependencyBlocked.size || cycleIds.size) warning.push(`${dependencyBlocked.size + cycleIds.size} task${dependencyBlocked.size + cycleIds.size === 1 ? " is" : "s are"} waiting on an unscheduled, future, or circular dependency.`);
    if (availableStart >= endMinute && pending.length) warning.push("Your workday has ended; no tasks were scheduled.");
    setPlannerWarning(warning.join(" "));
  };
  return (
    <div className="standard-page planner-page">
      <PageTitle eyebrow="MAKE ROOM FOR WHAT MATTERS" title="Smart planner" description="A realistic schedule built from due dates, estimated duration, and your working hours." action={<button className="button-primary" onClick={generate}><WandSparkles size={16} /> Generate My Smart Plan</button>} />
      <div className="planner-summary"><div className="planner-date-card"><span className="eyebrow">TODAY, AT A GLANCE</span><strong>{new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" }).format(new Date())}</strong><span>{todayTasks.length} due or overdue open {todayTasks.length === 1 ? "task" : "tasks"}</span></div><div className="planner-mini-stat"><span className="planner-stat-icon"><Clock3 size={16} /></span><strong>{generated || blocks.length ? `${Math.floor(freeTimeMinutes / 60)}h ${freeTimeMinutes % 60}m` : "—"}</strong><span>Free time</span></div><div className="planner-mini-stat"><span className="planner-stat-icon planner-stat-lime"><Target size={16} /></span><strong>{blocks.length}</strong><span>Scheduled</span></div></div>
      <div className="planner-main-grid">
        <section className="planner-timeline-card">
          <div className="section-heading planner-section-heading"><div><span className="eyebrow">YOUR FLOW</span><h2>Today's timeline</h2></div><span className="timeline-date-chip">{new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date())}</span></div>
          {blocks.length === 0 && !generated ? <div className="planner-empty"><div className="planner-empty-icon"><CalendarDays size={23} /></div><strong>Your day, with room to breathe.</strong><p>Schedules use only explicit work hours and task durations. Add estimates to tasks before planning; no capacity is guessed.</p><button className="text-button" onClick={generate}><Sparkles size={15} /> Generate My Smart Plan <span>↗</span></button></div> : blocks.length === 0 ? <div className="planner-empty"><div className="planner-empty-icon"><CheckCircle2 size={23} /></div><strong>{todayTasks.length ? "No tasks could be scheduled." : "Your list is clear."}</strong><p>{todayTasks.length ? "Add explicit durations and check your remaining working hours." : "No open tasks are due or overdue. Enjoy the breathing room."}</p></div> : <div className="timeline">
            <div className="timeline-label">{formatTime(startMinute / 60)}</div><div className="timeline-column" style={{ height: `${Math.max(240, ((endMinute - startMinute) / 60) * 66)}px` }}><span className="timeline-line" />{blocks.map((block, index) => <div key={block.task.id}><div className="timeline-block" style={{ top: `${((block.start - startMinute) / 60) * 66}px`, minHeight: `${Math.max(56, block.duration * 66)}px` }}><span className="timeline-block-time">{formatTime(block.start / 60)} — {formatTime((block.start + block.duration * 60) / 60)}</span><strong>{block.task.title}</strong><span className="timeline-block-category">{block.task.category} · {block.duration * 60} min</span><label className="reschedule-control">Move to <input type="time" value={`${String(Math.floor(block.start / 60)).padStart(2, "0")}:${String(block.start % 60).padStart(2, "0")}`} onChange={(event) => { if (!event.target.value) return; const newStart = parseClock(event.target.value); const end = newStart + block.duration * 60;             if (newStart < Math.max(startMinute, nowMinute) || end > endMinute || (newStart < 13 * 60 && end > 12 * 60) || blocks.some((other) => other.task.id !== block.task.id && newStart < other.start + other.duration * 60 && end > other.start)) { setPlannerWarning("That move would be in the past, cross lunch, exceed working hours, or overlap another scheduled task."); return; } onScheduleTasks([{ id: block.task.id, scheduledStart: toLocalDateTime(today, newStart), scheduledEnd: toLocalDateTime(today, end) }]); setPlannerWarning(""); }} /></label><button className={`task-check timeline-check ${block.task.completed ? "checked" : ""}`} onClick={() => onToggle(block.task.id)} aria-label="Complete task">{block.task.completed && <Check size={12} />}</button></div>{index < blocks.length - 1 && <div className="timeline-gap" style={{ top: `${((block.start + block.duration * 60 - startMinute) / 60) * 66}px` }}>+ reset & recharge</div>}</div>)}{startMinute < 12 * 60 && endMinute > 12 * 60 && <div className="timeline-hour-mark timeline-hour-12" style={{ top: `${(12 * 60 - startMinute) / 60 * 66}px` }}>12 PM <span>lunch & reset</span></div>}</div>
          </div>}
          {plannerWarning && <p className="inline-error"><AlertCircle size={14} />{plannerWarning}</p>}
        </section>
        <aside className="planner-aside">
          <section className="planner-ai-card"><div className="planner-ai-orb"><Sparkles size={18} /></div><span className="eyebrow">A THOUGHTFUL PLAN</span><h3>Less rushing.<br />More doing.</h3><p>Your plan is built on your actual due-today tasks, with high-priority items first and short breaks between work blocks.</p><div className="planner-ai-tag"><span /> Built on your task list</div></section>
          <section className="planner-queue-card"><div className="section-heading"><div><span className="eyebrow">ON DECK</span><h2>Due or overdue</h2></div><span className="queue-count">{todayTasks.length}</span></div>{todayTasks.length ? todayTasks.map((task) => <div className="queue-task" key={task.id}><span className={`queue-priority queue-${task.priority.toLowerCase()}`} /><div><strong>{task.title}</strong><span>{task.estimatedMinutes ? `${task.estimatedMinutes} min` : "Duration needed"} · {task.category}</span></div>{!task.estimatedMinutes && <button className="text-button" onClick={() => onEditTask(task)}>Add estimate</button>}</div>) : <p className="queue-empty">Nothing due today. Your schedule is yours.</p>}</section>
        </aside>
      </div>
      <p className="planner-disclaimer"><Sparkles size={14} /> Planning is local and deterministic. It respects your saved work hours, task estimates, lunch break, and already scheduled tasks; missing estimates are not guessed.</p>
    </div>
  );
}

const chartColors = ["#8973d2", "#b4cc72", "#e7a282", "#a9b5b5", "#e7bb67", "#89a9a0"];
export function AnalyticsPage({ tasks }: { tasks: Task[] }) {
  const [range, setRange] = useState<"7 days" | "30 days">("7 days");
  const weekStart = readAccountPreference("weekStart") || "Monday";
  const days = range === "7 days" ? 7 : 30;
  const weekStartDay = weekStart === "Sunday" ? 0 : 1;
  const todayDate = new Date();
  const currentWeekStart = new Date(todayDate);
  currentWeekStart.setDate(todayDate.getDate() - ((todayDate.getDay() - weekStartDay + 7) % 7));
  currentWeekStart.setHours(0, 0, 0, 0);
  const chartData = useMemo(() => {
    const dates = Array.from({ length: days }, (_, index) => {
      const date = new Date();
      if (days === 7) {
        date.setDate(date.getDate() - (days - index - 1));
      } else {
        date.setDate(date.getDate() - (days - index - 1));
      }
      const key = localDateString(date);
      return { key, day: new Intl.DateTimeFormat("en", { month: days === 7 ? undefined : "short", weekday: days === 7 ? "short" : undefined, day: days === 30 ? "numeric" : undefined }).format(date), completed: tasks.filter((task) => task.completed && task.completedAt === key).length };
    });
    return dates;
  }, [days, tasks]);
  const categoryData = categories.map((category, index) => ({ name: category, value: tasks.filter((task) => task.category === category).length, color: chartColors[index] })).filter((item) => item.value > 0);
  const totalDone = tasks.filter((task) => task.completed).length;
  const totalActive = tasks.filter((task) => !task.completed).length;
  const bestDay = [...chartData].sort((a, b) => b.completed - a.completed)[0];
  const createdThisWeek = tasks.filter((task) => new Date(task.createdAt) >= currentWeekStart);
  const completedThisWeek = createdThisWeek.filter((task) => task.completed && task.completedAt && new Date(`${task.completedAt}T00:00:00`) >= currentWeekStart).length;
  const weeklyRate = createdThisWeek.length ? Math.round((completedThisWeek / createdThisWeek.length) * 100) : null;
  return (
    <div className="standard-page analytics-page">
      <PageTitle eyebrow="A CLEARER VIEW OF YOUR PROGRESS" title="Your momentum" description="A little perspective on the work you've been putting in." action={<button className="range-select" onClick={() => setRange((current) => current === "7 days" ? "30 days" : "7 days")}>{range}<ChevronDown size={15} /></button>} />
      <div className="analytics-stat-grid"><div className="analytics-stat-card"><span className="analytics-stat-icon analytics-purple"><CheckCircle2 size={17} /></span><span className="eyebrow">TASKS COMPLETED</span><strong>{totalDone}</strong><small>All-time, on this device</small></div><div className="analytics-stat-card"><span className="analytics-stat-icon analytics-green"><Target size={17} /></span><span className="eyebrow">IN YOUR QUEUE</span><strong>{totalActive}</strong><small>Tasks still in progress</small></div><div className="analytics-stat-card"><span className="analytics-stat-icon analytics-peach"><Flame size={17} /></span><span className="eyebrow">BEST DAY IN LAST {days} DAYS</span><strong>{bestDay?.completed ? bestDay.day : "—"}</strong><small>{bestDay?.completed ?? 0} completed {bestDay?.completed === 1 ? "task" : "tasks"}</small></div><div className="analytics-stat-card"><span className="analytics-stat-icon analytics-purple"><BarChart3 size={17} /></span><span className="eyebrow">WEEKLY COMPLETION</span><strong>{weeklyRate === null ? "—" : `${weeklyRate}%`}</strong><small>{createdThisWeek.length ? `For ${createdThisWeek.length} task${createdThisWeek.length === 1 ? "" : "s"} created this week` : "No new tasks this week"}</small></div></div>
      <div className="analytics-grid">
        <section className="analytics-card completion-chart-card"><div className="section-heading"><div><span className="eyebrow">SHOWING UP ADDS UP</span><h2>Completion rhythm</h2></div><span className="chart-legend"><i /> Tasks completed</span></div><div className="chart-container"><ResponsiveContainer width="100%" height="100%"><AreaChart data={chartData} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}><defs><linearGradient id="completionFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#8973d2" stopOpacity={0.2} /><stop offset="100%" stopColor="#8973d2" stopOpacity={0.01} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#eeede8" strokeDasharray="3 5" /><XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#99988f" }} tickMargin={12} interval={days === 30 ? 4 : 0} /><YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#99988f" }} tickMargin={8} /><Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #eeede8", boxShadow: "0 6px 20px #25251b10", fontSize: 12 }} formatter={(value: number) => [value, "Completed"]} /><Area type="monotone" dataKey="completed" stroke="#8973d2" strokeWidth={2.5} fill="url(#completionFill)" activeDot={{ r: 5, fill: "#8973d2", stroke: "#fff", strokeWidth: 3 }} /></AreaChart></ResponsiveContainer></div><div className="chart-footer-note">Daily completions are based on tasks you marked done during this period.</div></section>
        <section className="analytics-card category-chart-card"><div className="section-heading"><div><span className="eyebrow">WHERE YOUR ENERGY GOES</span><h2>By category</h2></div></div>{categoryData.length ? <><div className="category-chart-wrap"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={categoryData} dataKey="value" nameKey="name" innerRadius="65%" outerRadius="88%" paddingAngle={4} stroke="none">{categoryData.map((item) => <Cell key={item.name} fill={item.color} />)}</Pie><Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #eeede8", boxShadow: "0 6px 20px #25251b10", fontSize: 12 }} /></PieChart></ResponsiveContainer><div className="category-total"><strong>{tasks.length}</strong><span>total tasks</span></div></div><div className="category-legend">{categoryData.map((item) => <div key={item.name}><i style={{ backgroundColor: item.color }} /><span>{item.name}</span><strong>{item.value}</strong></div>)}</div></> : <div className="chart-empty"><span className="empty-icon"><Target size={19} /></span><strong>Not enough data just yet</strong><p>As you add tasks, your categories will show up here.</p></div>}</section>
      </div>
      <section className="analytics-reflection"><span className="reflection-icon"><Sparkles size={18} /></span><div><span className="eyebrow">A NOTE ON YOUR DATA</span><p>Your charts reflect tasks stored in this browser only. Tasks are counted by the date you mark them complete.</p></div></section>
    </div>
  );
}

export function SettingsPage({ tasksCount, displayName, email, onNameChange, onClearTasks, onLogout, installAvailable, onInstall }: { tasksCount: number; displayName: string; email: string; onNameChange: (name: string) => void; onClearTasks: () => void; onLogout: () => Promise<void>; installAvailable: boolean; onInstall: () => void }) {
  const [notifications, setNotifications] = useState(() => readAccountPreference("notifications") === "true");
  const [weekStart, setWeekStart] = useState(() => readAccountPreference("weekStart") || "Monday");
  const [workStart, setWorkStart] = useState(() => readClockPreference("tasklens.workdayStart", "09:00"));
  const [workEnd, setWorkEnd] = useState(() => readClockPreference("tasklens.workdayEnd", "17:00"));
  const [saved, setSaved] = useState(false);
  const [resetMessage, setResetMessage] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [logoutError, setLogoutError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const toggleNotifications = async () => {
    const next = !notifications;
    setSettingsError("");
    if (next) {
      if (!("Notification" in window)) {
        setSettingsError("This browser doesn't support notifications. In-app reminders remain available.");
        return;
      }
      let permission: NotificationPermission;
      try {
        permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
      } catch (error) {
        console.error("TaskLens notification permission request failed.", error);
        setSettingsError("This browser couldn't request notification permission. You can enable it in browser settings.");
        return;
      }
      if (permission !== "granted") {
        setSettingsError("Notification permission wasn't granted. You can enable it in your browser settings.");
        return;
      }
    }
    setNotifications(next);
    writeAccountPreference("notifications", String(next));
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };
  const changeWeekStart = (value: string) => {
    setWeekStart(value);
    writeAccountPreference("weekStart", value);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };
  const updateWorkHours = (start: string, end: string) => {
    setWorkStart(start);
    setWorkEnd(end);
    writeAccountPreference("workdayStart", start);
    writeAccountPreference("workdayEnd", end);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };
  const clearAll = () => {
    if (!window.confirm("Remove all TaskLens tasks saved on this device? This can't be undone.")) return;
    onClearTasks();
    setResetMessage("Tasks cleared from this device.");
    window.setTimeout(() => setResetMessage(""), 3000);
  };
  return (
    <div className="standard-page settings-page">
      <PageTitle eyebrow="MAKE IT YOURS" title="Settings" description="A few thoughtful details to make TaskLens feel like yours." />
      <div className="settings-layout">
        <section className="settings-card"><div className="settings-section-head"><div className="settings-section-icon"><Target size={17} /></div><div><h2>Your profile</h2><p>Account details and this device's workspace.</p></div></div><div className="settings-row"><div><strong>Email</strong><span>Signed-in account</span></div><span className="settings-value">{email}</span></div><div className="settings-row"><div><strong>Your name</strong><span>Used in your dashboard greeting.</span></div><input className="settings-edit-input" aria-label="Your name" value={displayName === "there" ? "" : displayName} placeholder="Add your name" maxLength={40} onChange={(event) => onNameChange(event.target.value || "there")} /></div><div className="settings-row"><div><strong>Sign out</strong><span>End this session on this device.</span></div><button className="button-quiet" disabled={loggingOut} onClick={() => { setLoggingOut(true); setLogoutError(""); void onLogout().catch((error: unknown) => setLogoutError(error instanceof Error ? error.message : "Sign out failed.")).finally(() => setLoggingOut(false)); }}>{loggingOut ? "Signing out…" : "Sign out"}</button></div>{logoutError && <p className="settings-feedback settings-error"><AlertCircle size={14} />{logoutError}</p>}</section>
        <section className="settings-card"><div className="settings-section-head"><div className="settings-section-icon settings-icon-violet"><Sparkles size={17} /></div><div><h2>Your preferences</h2><p>Make the little things work your way.</p></div></div><div className="settings-row"><div><strong>Task reminders</strong><span>Browser reminders are checked while the app is open.</span></div><button className={`toggle-switch ${notifications ? "toggle-on" : ""}`} role="switch" aria-checked={notifications} aria-label="Task reminders" onClick={() => void toggleNotifications()}><i /></button></div>{settingsError && <p className="settings-feedback settings-error"><AlertCircle size={14} />{settingsError}</p>}<div className="settings-row"><div><strong>Week starts on</strong><span>Used to display your weekly activity.</span></div><select className="settings-select" value={weekStart} onChange={(event) => changeWeekStart(event.target.value)}><option>Monday</option><option>Sunday</option></select></div><div className="settings-row"><div><strong>Working hours</strong><span>Planner uses this available-time window.</span></div><span className="work-hours-inputs"><input aria-label="Workday starts" type="time" value={workStart} onChange={(event) => updateWorkHours(event.target.value, workEnd)} /><span>to</span><input aria-label="Workday ends" type="time" value={workEnd} onChange={(event) => updateWorkHours(workStart, event.target.value)} /></span></div><div className="settings-row"><div><strong>Appearance</strong><span>TaskLens is designed in warm light mode.</span></div><span className="appearance-chip"><span /> Warm light</span></div>{installAvailable && <div className="settings-row"><div><strong>Install TaskLens</strong><span>Add the app to your device home screen.</span></div><button className="button-primary" onClick={onInstall}>Install app</button></div>}</section>
        <section className="settings-card settings-danger-card"><div className="settings-section-head"><div className="settings-section-icon settings-icon-coral"><RotateCcw size={17} /></div><div><h2>Local data</h2><p>Clear the tasks stored on this device.</p></div></div><div className="settings-row"><div><strong>Clear all tasks</strong><span>This permanently removes all locally saved tasks.</span></div><button className="button-danger" onClick={clearAll}><Trash2 size={14} /> Clear tasks</button></div>{resetMessage && <p className="settings-feedback"><Check size={14} /> {resetMessage}</p>}</section>
      </div>
      {saved && <div className="save-toast"><Check size={14} /> Preference saved</div>}
      <p className="settings-footer">TaskLens AI · Each account has a separate local task store on this device.</p>
    </div>
  );
}
