import { sessionWorkspaceKey } from "./sessions";

export type EditableSession = {
  projectPath: string;
  state: string;
};

/** True while an Agent works and may write files of its own. "running" means
 * idle, so it never locks. */
export function isAgentWorking(state: string): boolean {
  return state === "busy" || state === "starting" || state === "stopping";
}

/** True when any session of the workspace is working, which locks writes in
 * the right sidebar. */
export function workspaceWriteLocked(
  sessions: readonly EditableSession[],
  projectPath: string,
): boolean {
  const key = sessionWorkspaceKey(projectPath);
  if (!key) return false;
  return sessions.some(
    (session) => sessionWorkspaceKey(session.projectPath) === key && isAgentWorking(session.state),
  );
}

export type LineEnding = "lf" | "crlf";

/** The line ending a file uses. A file without a line break counts as LF. */
export function detectLineEnding(text: string): LineEnding {
  return text.includes("\r\n") ? "crlf" : "lf";
}

/** Editor text: line breaks become "\n". */
export function toDocumentText(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/** Disk text: the editor text with the line ending the file used. */
export function toDiskText(text: string, ending: LineEnding): string {
  return ending === "crlf" ? text.replace(/\n/g, "\r\n") : text;
}
