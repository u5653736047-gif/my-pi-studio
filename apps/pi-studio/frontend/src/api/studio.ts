import {
  Studio,
  events,
  type CreateSessionInput as GeneratedCreateSessionInput,
  type SessionEvent as GeneratedSessionEvent,
  type SessionInfo as GeneratedSessionInfo,
} from "../generated/mygo";
import type { CreateSessionInput, Session, SessionEvent } from "../models/session";

export const studioApi = {
  async closeSession(sessionID: string): Promise<void> {
    await Studio.closeSession(sessionID);
  },
  async createSession(input: CreateSessionInput): Promise<Session> {
    return toSession(await Studio.createSession(toGeneratedCreateSessionInput(input)));
  },
  async listSessions(): Promise<Session[]> {
    const sessions = await Studio.listSessions();
    return sessions.map(toSession);
  },
  pickProject: () => Studio.pickProject(),
  async projectSessions(projectPath: string): Promise<Session[]> {
    const sessions = await Studio.projectSessions(projectPath);
    return sessions.map(toSession);
  },
  async sendPrompt(sessionID: string, message: string): Promise<void> {
    await Studio.sendPrompt(sessionID, message);
  },
  async sessionEvents(sessionID: string): Promise<SessionEvent[]> {
    const items = await Studio.sessionEvents(sessionID);
    return items.map(toSessionEvent);
  },
  async shutdownAll(): Promise<void> {
    await Studio.shutdownAll();
  },
  async stopSession(sessionID: string): Promise<void> {
    await Studio.stopSession(sessionID);
  },
} as const;

export function onSessionChanged(listener: (session: Session) => void): () => void {
  return events.sessionChanged.on((info) => listener(toSession(info)));
}

export function onSessionEvent(listener: (event: SessionEvent) => void): () => void {
  return events.sessionEvent.on((event) => listener(toSessionEvent(event)));
}

function toGeneratedCreateSessionInput(input: CreateSessionInput): GeneratedCreateSessionInput {
  return {
    name: input.name,
    projectPath: input.projectPath,
    allowDuplicate: input.allowDuplicate,
  };
}

function toSession(info: GeneratedSessionInfo): Session {
  return {
    id: info.id ?? "",
    name: info.name ?? "",
    projectPath: info.projectPath ?? "",
    state: info.state ?? "unknown",
    model: info.model ?? "",
    runtime: info.runtime ?? "",
    createdAt: info.createdAt ?? "",
    updatedAt: info.updatedAt ?? "",
    lastError: info.lastError || undefined,
  };
}

function toSessionEvent(event: GeneratedSessionEvent): SessionEvent {
  return {
    sequence: event.sequence ?? 0,
    sessionId: event.sessionId ?? "",
    kind: event.kind ?? "unknown",
    name: event.name ?? "",
    data: event.data,
    time: event.time ?? "",
  };
}
