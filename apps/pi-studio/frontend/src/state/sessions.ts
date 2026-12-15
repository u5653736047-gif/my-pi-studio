import type { Session } from "../models/session";

export type SessionListener = () => void;

export type SessionWorkspaceGroup = {
  key: string;
  projectPath: string;
  name: string;
  sessions: Session[];
};

export type WorkspaceOption = {
  projectPath: string;
  name: string;
};

type MutableSessionWorkspaceGroup = SessionWorkspaceGroup & {
  latestTime: number;
};

export class SessionStore {
  private readonly sessions = new Map<string, Session>();
  private readonly listeners = new Set<SessionListener>();
  private selectedSessionId: string | null = null;

  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  replaceAll(infos: Session[]): void {
    this.sessions.clear();
    for (const info of infos) {
      this.sessions.set(info.id, info);
    }
    this.notify();
  }

  upsert(info: Session): void {
    this.sessions.set(info.id, info);
    this.notify();
  }

  remove(sessionId: string): void {
    if (!this.sessions.delete(sessionId)) return;
    this.notify();
  }

  select(sessionId: string | null): void {
    if (this.selectedSessionId === sessionId) return;
    this.selectedSessionId = sessionId;
    this.notify();
  }

  get selectedId(): string | null {
    return this.selectedSessionId;
  }

  get selected(): Session | undefined {
    return this.selectedSessionId ? this.sessions.get(this.selectedSessionId) : undefined;
  }

  get size(): number {
    return this.sessions.size;
  }

  list(): Session[] {
    return sortedSessions(this.sessions.values());
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export function sessionMatches(info: Session, query: string): boolean {
  return [info.name, info.projectPath, info.model, stateLabel(info.state)]
    .filter(Boolean)
    .some((value) => value.toLowerCase().includes(query));
}

export function sortedSessions(infos: Iterable<Session>): Session[] {
  return [...infos].sort((a, b) => sessionTime(b) - sessionTime(a));
}

/**
 * Sessions whose conversation content is loaded at startup: updated within the
 * last 24 hours, capped at the 5 newest. Every session stays in the list; the
 * inactive ones load when the user selects them.
 */
export const startupSessionWindowMs = 24 * 60 * 60 * 1000;
export const startupSessionLimit = 5;

export function startupSessions(infos: Iterable<Session>, now = Date.now()): Session[] {
  const cutoff = now - startupSessionWindowMs;
  return sortedSessions(infos)
    .filter((info) => sessionTime(info) >= cutoff)
    .slice(0, startupSessionLimit);
}

export function newSessionWorkspacePath(infos: Iterable<Session>, selected: Session | undefined): string {
  if (selected?.projectPath) return selected.projectPath;
  return sortedSessions(infos)[0]?.projectPath ?? "";
}

export function groupSessionsByWorkspace(infos: Iterable<Session>): SessionWorkspaceGroup[] {
  const groups = new Map<string, MutableSessionWorkspaceGroup>();
  for (const info of sortedSessions(infos)) {
    const projectPath = info.projectPath;
    const key = sessionWorkspaceKey(projectPath);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        projectPath,
        name: workspaceName(projectPath),
        sessions: [],
        latestTime: 0,
      };
      groups.set(key, group);
    }
    group.sessions.push(info);
    group.latestTime = Math.max(group.latestTime, sessionTime(info));
  }
  return [...groups.values()].sort((a, b) => {
    return b.latestTime - a.latestTime || a.name.localeCompare(b.name, "zh-Hans-CN");
  });
}

export function listWorkspaceOptions(infos: Iterable<Session>, currentProjectPath = ""): WorkspaceOption[] {
  const options = groupSessionsByWorkspace(infos).map((group) => ({
    projectPath: group.projectPath,
    name: group.name,
  }));
  if (!currentProjectPath.trim()) return options;
  const currentKey = sessionWorkspaceKey(currentProjectPath);
  if (options.some((option) => sessionWorkspaceKey(option.projectPath) === currentKey)) return options;
  return [
    {
      projectPath: currentProjectPath,
      name: workspaceName(currentProjectPath),
    },
    ...options,
  ];
}

export function workspaceName(projectPath: string): string {
  const trimmed = projectPath.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return "未知工作区";
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? trimmed;
}

export function formatRelativeTime(value: string, now = Date.now()): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const diff = Math.max(0, now - time);
  if (diff < minute) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 2 * day) return "昨天";
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;

  const date = new Date(time);
  const month = date.getMonth() + 1;
  const dayOfMonth = date.getDate();
  if (date.getFullYear() === new Date(now).getFullYear()) {
    return `${month}月${dayOfMonth}日`;
  }
  return `${date.getFullYear()}年${month}月${dayOfMonth}日`;
}

export function sessionWorkspaceKey(projectPath: string): string {
  return projectPath.trim().replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
}

function sessionTime(info: Session): number {
  return Date.parse(info.updatedAt || info.createdAt || "") || 0;
}

export function stateLabel(state: string): string {
  switch (state) {
    case "starting":
      return "启动中";
    case "running":
      return "就绪";
    case "busy":
      return "运行中";
    case "stopping":
      return "停止中";
    case "error":
      return "错误";
    default:
      return state;
  }
}

export function isActive(state: string): boolean {
  return (
    state === "starting" ||
    state === "running" ||
    state === "busy" ||
    state === "stopping" ||
    state === "error"
  );
}
