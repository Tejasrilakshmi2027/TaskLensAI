import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BarChart3, Bell, CalendarDays, Check, ChevronDown, CircleHelp, Command, FileUp, Home,
  Inbox, ListTodo, Menu, Plus, Search, Settings, Sparkles, Target, X,
} from "lucide-react";
import {
  AnalyticsPage, CapturePage, PlannerPage, SettingsPage, TasksPage, TaskEditor,
  type InstallPromptEvent,
  type TaskEditorValues,
} from "./pages";
import { localDateString, type Page, type Task } from "./types";
import { taskApi } from "./api";
import type { AuthUser } from "./api";
import { AuthenticationScreen } from "./auth";
import { addDeletedTaskId, clearDeletedTaskIds, readAccountPreference, readDeletedTaskIds, readLocalTasks, setActiveAccount, writeAccountPreference, writeLocalTasks } from "./storage";

const pageIcons = {
  Home,
  Tasks: ListTodo,
  Capture: FileUp,
  Planner: CalendarDays,
  Analytics: BarChart3,
  Settings,
};

const desktopNavigation: Page[] = ["Home", "Tasks", "Capture", "Planner", "Analytics", "Settings"];
const mobileNavigation: Page[] = ["Home", "Tasks", "Capture", "Planner", "Settings"];
const AUTH_CHANGE_KEY = "tasklens.auth-change";
const initials = (name: string) => name === "there" ? "TL" : name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("");

function broadcastAuthenticationChange() {
  try {
    localStorage.setItem(AUTH_CHANGE_KEY, crypto.randomUUID());
  } catch (error) {
    console.error("TaskLens couldn't notify other tabs about an account change.", error);
  }
}

function mergeTaskSnapshots(localTasks: Task[], remoteTasks: Task[]): Task[] {
  const merged = new Map(localTasks.map((task) => [task.id, task]));
  for (const remote of remoteTasks) {
    const local = merged.get(remote.id);
    if (!local || remote.updatedAt > local.updatedAt) merged.set(remote.id, remote);
  }
  return [...merged.values()];
}

function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const sessionCheck = useRef(0);
  const activeUser = useRef<AuthUser | null>(null);

  useEffect(() => {
    let active = true;
    const handleUnauthorized = () => {
      sessionCheck.current += 1;
      if (activeUser.current) broadcastAuthenticationChange();
      activeUser.current = null;
      setActiveAccount("");
      setUser(null);
      setCheckingSession(false);
    };
    const handleAccountChange = (event: StorageEvent) => {
      if (event.key !== AUTH_CHANGE_KEY) return;
      const currentCheck = ++sessionCheck.current;
      setActiveAccount("");
      activeUser.current = null;
      setUser(null);
      setCheckingSession(true);
      void taskApi.session().then((sessionUser) => {
        if (active && currentCheck === sessionCheck.current) {
          setActiveAccount(sessionUser.id);
          activeUser.current = sessionUser;
          setUser(sessionUser);
        }
      }).catch(() => {
        if (active && currentCheck === sessionCheck.current) {
          activeUser.current = null;
          setUser(null);
        }
      }).finally(() => {
        if (active && currentCheck === sessionCheck.current) setCheckingSession(false);
      });
    };
    window.addEventListener("tasklens:unauthorized", handleUnauthorized);
    window.addEventListener("storage", handleAccountChange);
    const currentCheck = ++sessionCheck.current;
    void taskApi.session().then((sessionUser) => {
      if (active && currentCheck === sessionCheck.current) {
        setActiveAccount(sessionUser.id);
        activeUser.current = sessionUser;
        setUser(sessionUser);
      }
    }).catch(() => {
      if (active && currentCheck === sessionCheck.current) {
        activeUser.current = null;
        setUser(null);
      }
    }).finally(() => {
      if (active && currentCheck === sessionCheck.current) setCheckingSession(false);
    });
    return () => {
      active = false;
      window.removeEventListener("tasklens:unauthorized", handleUnauthorized);
      window.removeEventListener("storage", handleAccountChange);
    };
  }, []);

  const authenticate = (authenticatedUser: AuthUser) => {
    setActiveAccount(authenticatedUser.id);
    activeUser.current = authenticatedUser;
    setUser(authenticatedUser);
    broadcastAuthenticationChange();
  };
  const logout = async () => {
    await taskApi.logout();
    setActiveAccount("");
    activeUser.current = null;
    setUser(null);
    broadcastAuthenticationChange();
  };

  if (checkingSession) return <main className="auth-page"><p className="loading-banner">Checking your session…</p></main>;
  if (!user) return <AuthenticationScreen onAuthenticated={authenticate} />;
  return <AuthenticatedApp key={user.id} user={user} onLogout={logout} />;
}

function AuthenticatedApp({ user, onLogout }: { user: AuthUser; onLogout: () => Promise<void> }) {
  const [page, setPage] = useState<Page>("Home");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [taskModal, setTaskModal] = useState<Task | "new" | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [focusTaskSearch, setFocusTaskSearch] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"local" | "syncing" | "synced" | "error">("local");
  const [appError, setAppError] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [reminderTick, setReminderTick] = useState(0);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [displayName, setDisplayName] = useState(() => readAccountPreference("name") || user.name);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const today = localDateString(new Date());

  useEffect(() => {
    let active = true;
    const initialize = async () => {
      try {
        let localTasks = await readLocalTasks(user.id);
        if (!active) return;
        let finalTasks = localTasks;
        setTasks(localTasks);
        setTasksLoaded(true);
        let apiAvailable = false;
        try {
          await taskApi.health();
          apiAvailable = true;
          setSyncStatus("syncing");
          const [remoteTasks, deletedIds] = await Promise.all([taskApi.listTasks(), readDeletedTaskIds(user.id)]);
          finalTasks = mergeTaskSnapshots(localTasks, remoteTasks).filter((task) => !deletedIds.includes(task.id));
          await writeLocalTasks(user.id, finalTasks);
          if (active) setTasks(finalTasks);
          const synchronized = await taskApi.syncTasks(finalTasks, deletedIds);
          finalTasks = mergeTaskSnapshots(finalTasks, synchronized);
          await writeLocalTasks(user.id, finalTasks);
          if (active) setTasks(finalTasks);
          await clearDeletedTaskIds(user.id, deletedIds);
          if (active) setSyncStatus("synced");
        } catch {
          if (active) setSyncStatus(apiAvailable && navigator.onLine ? "error" : "local");
        }
        if (active && !readAccountPreference("onboarded") && finalTasks.length === 0) setWelcomeOpen(true);
      } catch (error) {
        console.error("TaskLens couldn't open local task storage.", error);
        if (active) {
          setAppError("Local task storage couldn't be opened. Check your browser storage settings and reload.");
          setTasksLoaded(true);
        }
      }
    };
    void initialize();
    return () => { active = false; };
  }, [user.id]);

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
  }, []);

  const installApp = async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      setInstallPrompt(null);
    } catch (error) {
      console.error("TaskLens install prompt failed.", error);
      setAppError("TaskLens couldn't open the install prompt. Use your browser menu to install the app.");
    }
  };

  const finishOnboarding = (name: string) => {
    const cleanName = name.trim().slice(0, 40) || "there";
    writeAccountPreference("name", cleanName);
    writeAccountPreference("onboarded", "true");
    setDisplayName(cleanName);
    setWelcomeOpen(false);
  };

  useEffect(() => {
    const timer = window.setInterval(() => setReminderTick((value) => value + 1), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!tasksLoaded || readAccountPreference("notifications") !== "true" || !("Notification" in window) || Notification.permission !== "granted") return;
    const now = Date.now();
    let previous: string[] = [];
    try {
      const parsed: unknown = JSON.parse(readAccountPreference("notified") || "[]");
      if (Array.isArray(parsed) && parsed.every((value) => typeof value === "string")) previous = parsed;
    } catch (error) {
      console.error("TaskLens couldn't read its local notification history.", error);
    }
    const delivered = new Set(previous);
    let updated = false;
    const notify = (title: string, body: string, tag: string) => {
      const options = { body, icon: "/icon.svg", tag };
      const showFallback = () => { new Notification(title, options); };
      const notification = "serviceWorker" in navigator
        ? navigator.serviceWorker.getRegistration().then((registration) => registration ? registration.showNotification(title, options) : showFallback())
        : Promise.resolve().then(showFallback);
      void notification.catch((error: unknown) => console.error("TaskLens couldn't display a reminder notification.", error));
    };
    for (const task of tasks) {
      if (task.completed) continue;
      if (task.reminderAt) {
        const reminder = new Date(task.reminderAt).getTime();
        const key = `${task.id}:${task.reminderAt}`;
        if (Number.isFinite(reminder) && reminder <= now && reminder >= now - 24 * 60 * 60 * 1000 && !delivered.has(key)) {
          delivered.add(key);
          updated = true;
          notify("TaskLens reminder", task.title, key);
        }
      }
      if (task.dueDate && task.dueDate <= today) {
        const overdue = task.dueDate < today;
        const key = `${overdue ? "overdue" : "deadline"}:${task.id}:${task.dueDate}`;
        if (!delivered.has(key)) {
          delivered.add(key);
          updated = true;
          notify(overdue ? "Overdue task" : "Due today", task.title, key);
        }
      }
    }
    if (updated) writeAccountPreference("notified", JSON.stringify([...delivered].slice(-500)));
  }, [tasks, tasksLoaded, reminderTick]);

  useEffect(() => {
    if (!tasksLoaded) return;
    let active = true;
    const persist = async () => {
      try {
        await writeLocalTasks(user.id, tasks);
        if (navigator.onLine && syncStatus !== "local") setSyncStatus("syncing");
        if (navigator.onLine) {
          const deletedIds = await readDeletedTaskIds(user.id);
          const synchronized = await taskApi.syncTasks(tasks, deletedIds);
          const reconciled = mergeTaskSnapshots(tasks, synchronized);
          const changed = reconciled.some((task) => tasks.find((current) => current.id === task.id)?.updatedAt !== task.updatedAt);
          if (changed) {
            await writeLocalTasks(user.id, reconciled);
            if (active) setTasks(reconciled);
          }
          await clearDeletedTaskIds(user.id, deletedIds);
          if (active) setSyncStatus("synced");
        }
      } catch (error) {
        console.error("TaskLens couldn't save or synchronize tasks.", error);
        if (active && navigator.onLine) {
          setSyncStatus("error");
          setAppError("Your tasks are saved on this device, but changes couldn't sync to the server.");
        }
      }
    };
    void persist();
    return () => { active = false; };
  }, [tasks, tasksLoaded, user.id]);

  useEffect(() => {
    const handleOnline = async () => {
      if (!tasksLoaded) return;
      setSyncStatus("syncing");
      try {
        const deletedIds = await readDeletedTaskIds(user.id);
        const synchronized = await taskApi.syncTasks(tasks, deletedIds);
        const reconciled = mergeTaskSnapshots(tasks, synchronized);
        const changed = reconciled.some((task) => tasks.find((current) => current.id === task.id)?.updatedAt !== task.updatedAt);
        if (changed) {
          await writeLocalTasks(user.id, reconciled);
          setTasks(reconciled);
        }
        await clearDeletedTaskIds(user.id, deletedIds);
        setSyncStatus("synced");
      } catch (error) {
        console.error("TaskLens could not synchronize after reconnecting.", error);
        setSyncStatus("error");
      }
    };
    const handleOffline = () => setSyncStatus("local");
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [tasks, tasksLoaded, user.id]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPage("Tasks");
        setFocusTaskSearch(true);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const stats = useMemo(() => {
    const completedToday = tasks.filter((task) => task.completed && task.completedAt === today).length;
    const dueToday = tasks.filter((task) => task.dueDate === today && !task.completed).length;
    const overdue = tasks.filter((task) => !task.completed && Boolean(task.dueDate && task.dueDate < today)).length;
    const totalToday = completedToday + dueToday + overdue;
    const score = totalToday > 0 ? Math.round((completedToday / totalToday) * 100) : 0;
    return { completedToday, dueToday, overdue, totalToday, score };
  }, [tasks, today]);
  const notifications = useMemo(() => {
    const now = Date.now();
    const overdue = tasks.filter((task) => !task.completed && task.dueDate && task.dueDate < today).map((task) => ({ id: `overdue:${task.id}`, title: task.title, description: "Overdue task", kind: "overdue" }));
    const dueSoon = tasks.filter((task) => !task.completed && task.dueDate && task.dueDate >= today && task.dueDate <= localDateString(new Date(Date.now() + 86400000))).map((task) => ({
      id: `deadline:${task.id}`,
      title: task.title,
      description: task.dueDate === today ? "Deadline is today" : "Deadline is tomorrow",
      kind: "reminder",
    }));
    const reminders = tasks.filter((task) => !task.completed && task.reminderAt && new Date(task.reminderAt).getTime() <= now + 24 * 60 * 60 * 1000).map((task) => ({
      id: `reminder:${task.id}`,
      title: task.title,
      description: `Reminder ${new Date(task.reminderAt!).getTime() <= now ? "is due" : `at ${new Date(task.reminderAt!).toLocaleString()}`}`,
      kind: "reminder",
    }));
    return [...overdue, ...dueSoon, ...reminders].slice(0, 8);
  }, [tasks, today, reminderTick]);

  const addTasks = (values: TaskEditorValues[]) => {
    const now = new Date().toISOString();
    const existingTitles = new Set(tasks.filter((task) => !task.completed).map((task) => task.title.trim().toLowerCase()));
    const created: Task[] = [];
    let duplicateCount = 0;
    for (const value of values) {
      const normalizedTitle = value.title.trim().toLowerCase();
      if (existingTitles.has(normalizedTitle)) {
        duplicateCount += 1;
        continue;
      }
      existingTitles.add(normalizedTitle);
      created.push({ ...value, id: crypto.randomUUID(), completed: false, createdAt: now, updatedAt: now, source: value.source ?? "manual" });
    }
    if (duplicateCount) {
      setAppError(`Skipped ${duplicateCount} duplicate task${duplicateCount === 1 ? "" : "s"}.`);
      window.setTimeout(() => setAppError(""), 3500);
    }
    if (created.length) setTasks((current) => [...created, ...current]);
    if (values.length === 1 && created.length) setTaskModal(null);
  };
  const addTask = (values: TaskEditorValues) => addTasks([values]);

  const updateTask = (id: string, values: TaskEditorValues) => {
    const now = new Date().toISOString();
    const duplicate = tasks.some((task) => task.id !== id && !task.completed && task.title.trim().toLowerCase() === values.title.trim().toLowerCase());
    if (duplicate) {
      setAppError("Another open task already has that title.");
      window.setTimeout(() => setAppError(""), 3500);
      return;
    }
    setTasks((current) => current.map((task) => {
      if (task.id !== id) return task;
      const scheduleChanged = task.dueDate !== values.dueDate || task.dueTime !== values.dueTime || task.priority !== values.priority || task.estimatedMinutes !== values.estimatedMinutes || JSON.stringify(task.dependsOn ?? []) !== JSON.stringify(values.dependsOn);
      return { ...task, ...values, updatedAt: now, ...(scheduleChanged ? { scheduledStart: undefined, scheduledEnd: undefined } : {}) };
    }));
    setTaskModal(null);
  };

  const deleteTask = (id: string) => {
    void addDeletedTaskId(user.id, id).then(() => {
      setTasks((current) => current.filter((task) => task.id !== id));
    }).catch((error: unknown) => {
      console.error("TaskLens couldn't save a task deletion for sync.", error);
      setAppError("The task couldn't be deleted safely because its sync status couldn't be saved.");
    });
  };

  const toggleTask = (id: string) => {
    setTasks((current) => current.map((task) => {
      if (task.id !== id) return task;
      const completed = !task.completed;
      return { ...task, completed, updatedAt: new Date().toISOString(), completedAt: completed ? today : undefined };
    }));
  };

  const scheduleTasks = (updates: Array<{ id: string; scheduledStart: string; scheduledEnd: string }>) => {
    const now = new Date().toISOString();
    const scheduleById = new Map(updates.map((update) => [update.id, update]));
    setTasks((current) => current.map((task) => {
      const update = scheduleById.get(task.id);
      return update ? { ...task, scheduledStart: update.scheduledStart, scheduledEnd: update.scheduledEnd, updatedAt: now } : task;
    }));
  };

  const currentPage = () => {
    switch (page) {
      case "Home":
        return <Dashboard tasks={tasks} stats={stats} displayName={displayName} onNavigate={setPage} onToggle={toggleTask} onNewTask={() => setTaskModal("new")} />;
      case "Tasks":
        return <TasksPage tasks={tasks} onToggle={toggleTask} onNewTask={() => setTaskModal("new")} onDeleteTask={deleteTask} onEditTask={setTaskModal} focusSearch={focusTaskSearch} />;
      case "Capture":
        return <CapturePage onCreateTasks={addTasks} />;
      case "Planner":
        return <PlannerPage tasks={tasks} onToggle={toggleTask} onEditTask={setTaskModal} onScheduleTasks={scheduleTasks} />;
      case "Analytics":
        return <AnalyticsPage tasks={tasks} />;
      case "Settings":
        return <SettingsPage tasksCount={tasks.length} displayName={displayName} email={user.email} onLogout={onLogout} onNameChange={(name) => { setDisplayName(name); writeAccountPreference("name", name); }} installAvailable={Boolean(installPrompt)} onInstall={() => void installApp()} onClearTasks={() => { void Promise.all(tasks.map((task) => addDeletedTaskId(user.id, task.id))).then(() => { setTasks([]); }).catch((error: unknown) => { console.error("TaskLens couldn't save task deletions.", error); setAppError("Tasks could not be cleared because local sync storage failed."); }); }} />;
    }
  };

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="brand-lockup">
          <div className="brand-mark"><Command size={19} strokeWidth={2.2} /></div>
          <span>tasklens<span className="brand-ai">.ai</span></span>
          <button className="icon-button sidebar-close" aria-label="Close menu" onClick={() => setSidebarOpen(false)}><X size={18} /></button>
        </div>
        <div className="workspace-switcher">
          <div className="workspace-avatar">S</div>
          <div className="workspace-copy"><strong>My workspace</strong><span>Local-first workspace</span></div>
          <ChevronDown size={15} className="muted-icon" />
        </div>
        <p className="nav-label">WORKSPACE</p>
        <nav className="primary-nav" aria-label="Main navigation">
          {desktopNavigation.map((item) => {
            const Icon = pageIcons[item];
            return (
              <button key={item} className={`nav-item ${page === item ? "active" : ""}`} onClick={() => { setPage(item); setSidebarOpen(false); }}>
                <Icon size={18} strokeWidth={1.8} /><span>{item}</span>
                {item === "Tasks" && <span className="nav-count">{tasks.filter((task) => !task.completed).length}</span>}
                {item === "Capture" && <span className="nav-new">NEW</span>}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-tip">
            <div className="tip-icon"><Sparkles size={16} /></div>
            <span className="tip-eyebrow">A LITTLE NUDGE</span>
            <p>Small steps add up to remarkable things.</p>
            <div className="tip-progress"><span style={{ width: `${stats.totalToday > 0 ? Math.round((stats.completedToday / stats.totalToday) * 100) : 0}%` }} /></div>
            <small>{stats.completedToday} of {stats.totalToday || 0} daily tasks done</small>
          </div>
          <button className="help-link" onClick={() => setHelpOpen(true)}><CircleHelp size={17} /> Help & support</button>
          <div className="profile-row">
            <div className="profile-avatar">{initials(displayName)}</div>
            <div className="profile-copy"><strong>{displayName}</strong><span>Local workspace</span></div>
            <span className="more-dots" aria-hidden="true"><MoreDots /></span>
          </div>
        </div>
      </aside>
      {sidebarOpen && <button className="mobile-backdrop" aria-label="Close menu" onClick={() => setSidebarOpen(false)} />}
      <main className="main-panel">
        <header className="topbar">
          <button className="icon-button mobile-menu-button" aria-label="Open menu" onClick={() => setSidebarOpen(true)}><Menu size={21} /></button>
          <div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-slash">/</span><strong>{page}</strong></div>
          <div className="topbar-actions">
            <button className="search-trigger" onClick={() => { setPage("Tasks"); setFocusTaskSearch(true); }}><Search size={16} /><span>Search anything</span><kbd>Ctrl K</kbd></button>
            <div className={`sync-indicator sync-${syncStatus}`} title={`Task storage: ${syncStatus}`}><span />{syncStatus === "synced" ? "Synced" : syncStatus === "syncing" ? "Syncing" : syncStatus === "error" ? "Sync issue" : "On device"}</div>
            <div className="notification-wrap"><button className="icon-button notification-button" aria-label={`Notifications${notifications.length ? `, ${notifications.length} items` : ""}`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen((open) => !open)}><Bell size={17} />{notifications.length > 0 && <span className="notification-count">{notifications.length}</span>}</button>{notificationsOpen && <div className="notification-popover"><div className="notification-popover-head"><strong>Notifications</strong><span>{notifications.length}</span></div>{notifications.length ? notifications.map((item) => <button className="notification-item" key={item.id} onClick={() => { setPage("Tasks"); setNotificationsOpen(false); }}><span className={`notification-mark ${item.kind}`} /><span><strong>{item.title}</strong><small>{item.description}</small></span></button>) : <div className="notification-empty"><Bell size={17} /><span>You're all caught up.</span></div>}<p>Reminders are checked while TaskLens is open.</p></div>}</div>
            <button className="topbar-add" onClick={() => setTaskModal("new")}><Plus size={16} /><span>New task</span></button>
            <button className="profile-avatar top-avatar" aria-label="Open settings" onClick={() => setPage("Settings")}>{initials(displayName)}</button>
          </div>
        </header>
        <div className="content-area">
          {!tasksLoaded && <div className="loading-banner">Opening your tasks…</div>}
          {appError && <div className="app-alert" role="status"><span>{appError}</span><button aria-label="Dismiss message" onClick={() => setAppError("")}><X size={15} /></button></div>}
          <AnimatePresence mode="wait">
            <motion.div key={page} className="page-transition" initial={{ opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18 }}>
              {currentPage()}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>
      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        {mobileNavigation.map((item) => {
          const Icon = pageIcons[item];
          return (
            <button key={item} className={`mobile-nav-item ${page === item || (item === "Settings" && page === "Analytics") ? "active" : ""}`} onClick={() => setPage(item)}>
              {item === "Capture" ? <span className="mobile-capture-icon"><Icon size={19} /></span> : <Icon size={20} strokeWidth={1.8} />}
              <span>{item === "Settings" ? "Profile" : item}</span>
            </button>
          );
        })}
      </nav>
      <AnimatePresence>
        {welcomeOpen && <WelcomeOnboarding onComplete={finishOnboarding} />}
      </AnimatePresence>
      <AnimatePresence>
        {taskModal && (
          <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(event) => { if (event.target === event.currentTarget) setTaskModal(null); }}>
            <motion.div className="task-modal" initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.2 }}>
              <div className="modal-head"><div><span className="eyebrow">MAKE IT HAPPEN</span><h2>{taskModal === "new" ? "New task" : "Edit task"}</h2></div><button className="icon-button" onClick={() => setTaskModal(null)} aria-label="Close"><X size={19} /></button></div>
              <TaskEditor key={taskModal === "new" ? "new" : taskModal.id} initialTask={taskModal === "new" ? undefined : taskModal} availableTasks={tasks} submitLabel={taskModal === "new" ? "Add task" : "Save changes"} onSubmit={(values) => taskModal === "new" ? addTask(values) : updateTask(taskModal.id, values)} onCancel={() => setTaskModal(null)} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} onNavigate={(target) => { setHelpOpen(false); setPage(target); }} />}
      </AnimatePresence>
    </div>
  );
}

function HelpDialog({ onClose, onNavigate }: { onClose: () => void; onNavigate: (page: Page) => void }) {
  return (
    <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <motion.section className="task-modal help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title" initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.2 }}>
        <div className="modal-head"><div><span className="eyebrow">TASKLENS BASICS</span><h2 id="help-title">Help & support</h2></div><button className="icon-button" onClick={onClose} aria-label="Close help"><X size={19} /></button></div>
        <div className="help-content">
          <section><strong>Capture safely</strong><p>OCR stays in your browser. Extracted text is sent to your configured TaskLens API only when you request task suggestions. Speech recognition may use your browser provider.</p></section>
          <section><strong>Find your tasks</strong><p>Tasks are saved in an account-specific browser store first and sync to your authenticated TaskLens account when the API is available.</p></section>
          <section><strong>Camera, microphone, and reminders</strong><p>Allow camera or microphone access when prompted. Browser reminders are checked while TaskLens is open; they are not push notifications.</p></section>
        </div>
        <div className="form-actions"><button className="button-quiet" onClick={() => onNavigate("Settings")}>Open settings</button><button className="button-primary" onClick={() => onNavigate("Capture")}>Go to capture</button></div>
      </motion.section>
    </motion.div>
  );
}

function MoreDots() {
  return <span className="more-dots">•••</span>;
}

function WelcomeOnboarding({ onComplete }: { onComplete: (name: string) => void }) {
  const [name, setName] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onComplete(name);
  };
  return (
    <motion.div className="modal-backdrop onboarding-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.section className="onboarding-card" initial={{ opacity: 0, y: 16, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }} aria-labelledby="onboarding-title">
        <div className="onboarding-brand"><div className="brand-mark"><Command size={19} /></div><span>tasklens<span className="brand-ai">.ai</span></span></div>
        <div className="onboarding-art"><span><Sparkles size={21} /></span><i /><i /><i /></div>
        <p className="eyebrow">A LITTLE MORE CLARITY, EVERY DAY</p>
        <h2 id="onboarding-title">Make space for<br />what matters.</h2>
        <p className="onboarding-description">Catch the notes, ideas, and small commitments on your mind. TaskLens helps you shape them into a calmer plan.</p>
        <form onSubmit={submit}>
          <label className="field-label">What should we call you? <span className="optional-label">optional</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" maxLength={40} autoComplete="given-name" /></label>
          <div className="onboarding-benefits"><span><Check size={14} /> Start with a blank workspace</span><span><Check size={14} /> Account-scoped local-first storage</span></div>
          <button type="submit" className="button-primary onboarding-submit">Get started <span>→</span></button>
        </form>
        <p className="onboarding-note">Your offline tasks stay on this device under your signed-in account.</p>
      </motion.section>
    </motion.div>
  );
}

interface DashboardProps {
  tasks: Task[];
  stats: { completedToday: number; dueToday: number; overdue: number; totalToday: number; score: number };
  displayName: string;
  onNavigate: (page: Page) => void;
  onToggle: (id: string) => void;
  onNewTask: () => void;
}

function Dashboard({ tasks, stats, displayName, onNavigate, onToggle, onNewTask }: DashboardProps) {
  const [insight, setInsight] = useState<{ insight: string; provider: "gemini" | "local" } | null>(null);
  const todayString = localDateString(new Date());
  const todayTasks = tasks.filter((task) => (task.dueDate && task.dueDate <= todayString) || (task.completed && task.completedAt === todayString));
  const upcoming = tasks.filter((task) => !task.completed && task.dueDate && task.dueDate >= todayString).sort((a, b) => (a.dueDate ?? "9999-12-31").localeCompare(b.dueDate ?? "9999-12-31")).slice(0, 3);
  const priorityTasks = tasks.filter((task) => !task.completed && (task.priority === "Urgent" || task.priority === "High"))
    .sort((a, b) => (a.priority === "Urgent" ? 0 : 1) - (b.priority === "Urgent" ? 0 : 1) || (a.dueDate ?? "9999-12-31").localeCompare(b.dueDate ?? "9999-12-31"))
    .slice(0, 3);
  const dateLabel = new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" }).format(new Date());
  const progress = stats.totalToday > 0 ? Math.round((stats.completedToday / stats.totalToday) * 100) : 0;
  const greeting = new Date().getHours() < 12 ? "Good morning" : new Date().getHours() < 18 ? "Good afternoon" : "Good evening";

  useEffect(() => {
    let active = true;
    void taskApi.productivityInsight(tasks, Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC").then((result) => {
      if (active) setInsight(result);
    }).catch((error: unknown) => {
      console.error("TaskLens couldn't load a productivity insight.", error);
    });
    return () => { active = false; };
  }, [tasks]);

  return (
    <div className="dashboard-page">
      <div className="welcome-row">
        <div><p className="date-line">{dateLabel}<span className="date-dot" />YOUR SPACE, IN FOCUS</p><h1>{greeting}, {displayName}<span className="greeting-wave">✳</span></h1><p className="welcome-subtitle">A little clarity goes a long way. Here's your day, at a glance.</p></div>
        <button className="button-primary" onClick={() => onNavigate("Capture")}><Sparkles size={16} /> Capture an idea</button>
      </div>

      <div className="dashboard-grid">
        <section className="hero-card">
          <div className="hero-card-top"><div><span className="hero-label"><span className="pulse-dot" /> YOUR DAILY RHYTHM</span><h2>You're finding<br />your flow.</h2><p>Every focused moment is a step forward.<br className="desktop-only" /> Keep the good energy going.</p></div>
            <div className="score-gauge" style={{ "--score": `${stats.score * 3.6}deg` } as CSSProperties}><div className="score-gauge-inner"><span>{stats.score}</span><small>score</small></div></div>
          </div>
          <div className="hero-divider" />
          <div className="hero-stats">
            <div className="hero-stat"><span className="stat-icon mint"><Check size={14} /></span><div><strong>{stats.completedToday}</strong><span>Done today</span></div></div>
            <div className="hero-stat"><span className="stat-icon violet"><Target size={14} /></span><div><strong>{stats.dueToday}</strong><span>Still in play</span></div></div>
            <div className="hero-stat"><span className="stat-icon coral"><CalendarDays size={14} /></span><div><strong>{stats.overdue}</strong><span>Past due</span></div></div>
          </div>
          <div className="hero-progress"><span>Today's progress</span><strong>{progress}%</strong><div className="progress-track"><span style={{ width: `${progress}%` }} /></div></div>
          <span className="hero-orb hero-orb-one" /><span className="hero-orb hero-orb-two" />
        </section>

        <section className="panel-card focus-card">
          <div className="section-heading"><div><span className="eyebrow">ONE THING AT A TIME</span><h2>On your radar</h2></div><button className="text-button" onClick={() => onNavigate("Tasks")}>All tasks <span>↗</span></button></div>
          {priorityTasks.length > 0 ? <div className="priority-list">{priorityTasks.map((task) => <TaskRow key={task.id} task={task} onToggle={onToggle} compact />)}</div> : <EmptyState icon={<Check size={18} />} title="You're all caught up" description="No high-priority tasks right now." />}
          <button className="add-task-link" onClick={onNewTask}><span><Plus size={15} /></span>Add a task to your list</button>
        </section>

        <section className="panel-card progress-card">
          <div className="section-heading"><div><span className="eyebrow">THE BIG PICTURE</span><h2>Today's progress</h2></div><button className="round-action" onClick={() => onNavigate("Analytics")} aria-label="Open analytics">↗</button></div>
          <div className="progress-card-body">
            <div className="progress-ring" style={{ "--progress": `${progress * 3.6}deg` } as CSSProperties}><div><strong>{stats.completedToday}<span>/{stats.totalToday}</span></strong><small>tasks done</small></div></div>
            <div className="progress-copy"><strong>{progress === 100 ? "Beautifully done." : progress > 0 ? "You're building momentum." : "Your day is wide open."}</strong><p>{stats.dueToday > 0 ? `${stats.dueToday} ${stats.dueToday === 1 ? "task" : "tasks"} left on today's list.` : "Nothing pressing. Choose what matters."}</p><div className="progress-legend"><span><i className="legend-done" />Completed</span><span><i className="legend-open" />In progress</span></div></div>
          </div>
          <div className="mini-bars" aria-label={`${stats.completedToday} completed out of ${stats.totalToday} tasks today`}>{todayTasks.length > 0 ? todayTasks.map((task) => <span key={task.id} className={task.completed ? "bar-done" : ""} title={task.title} />) : <span className="bar-empty" />}</div>
        </section>

        <section className="panel-card upcoming-card">
          <div className="section-heading"><div><span className="eyebrow">COMING UP</span><h2>Next on the list</h2></div><button className="text-button" onClick={() => onNavigate("Planner")}>Open planner <span>↗</span></button></div>
          {upcoming.length > 0 ? <div className="upcoming-list">{upcoming.map((task) => <UpcomingRow key={task.id} task={task} today={todayString} />)}</div> : <EmptyState icon={<CalendarDays size={18} />} title="Nothing scheduled yet" description="Add a task to see it here." />}
        </section>

        <section className="insight-card">
          <div className="insight-sparkle"><Sparkles size={16} /></div><div className="insight-content"><span className="eyebrow">A THOUGHT FOR TODAY · {insight?.provider === "gemini" ? "GEMINI" : "LOCAL TASK DATA"}</span><p>{insight?.insight ?? (tasks.length ? `You have ${stats.overdue} overdue task${stats.overdue === 1 ? "" : "s"} and ${tasks.filter((task) => !task.completed).length} open. Start with one defined next step.` : "Start with one small task. Your dashboard will turn your real activity into a clearer picture.")}</p></div><button className="insight-action" onClick={() => onNavigate("Planner")} aria-label="View planner">↗</button>
        </section>

        <section className="quick-capture">
          <div className="capture-copy"><div className="capture-icon"><Inbox size={20} /></div><div><span className="eyebrow">OUT OF YOUR HEAD, INTO YOUR DAY</span><h3>Catch it before it slips away.</h3><p>Notes, voice, screenshots — give every good idea a home.</p></div></div>
          <div className="capture-actions"><button onClick={() => onNavigate("Capture")}><FileUp size={15} /> Quick capture</button><button onClick={onNewTask}><Plus size={15} /> New task</button></div>
        </section>
      </div>
    </div>
  );
}

function TaskRow({ task, onToggle, compact = false }: { task: Task; onToggle: (id: string) => void; compact?: boolean }) {
  return (
    <div className={`task-row ${task.completed ? "task-completed" : ""} ${compact ? "task-row-compact" : ""}`}>
      <button className={`task-check ${task.completed ? "checked" : ""}`} onClick={() => onToggle(task.id)} aria-label={task.completed ? "Mark incomplete" : "Complete task"}>{task.completed && <Check size={13} />}</button>
      <div className="task-row-copy"><strong>{task.title}</strong><span>{task.category}<i />{task.dueTime || (task.dueDate ? new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date(`${task.dueDate}T12:00:00`)) : "No deadline")}</span></div>
      <span className={`priority-pill priority-${task.priority.toLowerCase()}`}>{task.priority}</span>
    </div>
  );
}

function UpcomingRow({ task, today }: { task: Task; today: string }) {
  const date = task.dueDate ? new Date(`${task.dueDate}T12:00:00`) : new Date(0);
  const dateText = !task.dueDate ? "No date" : task.dueDate === today ? "Today" : task.dueDate === localDateString(new Date(Date.now() + 86400000)) ? "Tomorrow" : new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(date);
  return <div className="upcoming-row"><div className="upcoming-date"><strong>{date.getDate()}</strong><span>{new Intl.DateTimeFormat("en", { month: "short" }).format(date)}</span></div><div className="upcoming-copy"><strong>{task.title}</strong><span>{task.category} <i /> {dateText}{task.dueTime ? ` · ${task.dueTime}` : ""}</span></div><span className={`priority-dot priority-dot-${task.priority.toLowerCase()}`} /></div>;
}

function EmptyState({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return <div className="empty-state"><span className="empty-icon">{icon}</span><strong>{title}</strong><p>{description}</p></div>;
}

export default App;
