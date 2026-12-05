import type { Session } from "../models/session";

export type SessionAttention = "none" | "unread" | "error";

export type AttentionListener = () => void;

export class AttentionStore {
  private readonly lastViewedAt = new Map<string, number>();
  private readonly listeners = new Set<AttentionListener>();

  subscribe(listener: AttentionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  reconcile(sessions: Session[]): void {
    let changed = false;
    const sessionIds = new Set<string>();
    for (const session of sessions) {
      sessionIds.add(session.id);
      if (!this.lastViewedAt.has(session.id)) {
        this.lastViewedAt.set(session.id, sessionTime(session.updatedAt));
        changed = true;
      }
    }
    for (const sessionId of this.lastViewedAt.keys()) {
      if (!sessionIds.has(sessionId)) {
        this.lastViewedAt.delete(sessionId);
        changed = true;
      }
    }
    if (changed) this.notify();
  }

  markViewed(sessionId: string, now = Date.now()): void {
    if (this.lastViewedAt.get(sessionId) === now) return;
    this.lastViewedAt.set(sessionId, now);
    this.notify();
  }

  attentionFor(session: Session, selected: boolean, now = Date.now()): SessionAttention {
    if (selected) return "none";
    const viewedAt = this.lastViewedAt.get(session.id) ?? now;
    if (sessionTime(session.updatedAt) <= viewedAt) return "none";
    return session.state === "error" ? "error" : "unread";
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

function sessionTime(value: string): number {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}
