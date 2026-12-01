import type { Session } from "../models/session";

export type SessionListener = () => void;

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
  return [...infos].sort((a, b) => {
    const aTime = Date.parse(a.updatedAt || a.createdAt || "") || 0;
    const bTime = Date.parse(b.updatedAt || b.createdAt || "") || 0;
    return bTime - aTime;
  });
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
    case "stopped":
      return "已停止";
    case "error":
      return "错误";
    default:
      return state;
  }
}

export function isActive(state: string): boolean {
  return state === "starting" || state === "running" || state === "busy" || state === "stopping";
}
