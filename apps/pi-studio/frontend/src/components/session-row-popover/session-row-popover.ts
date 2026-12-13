import "./session-row-popover.css";

import type { Session } from "../../models/session";
import { formatRunElapsedWords } from "../../state/run-clock";
import { formatRelativeTime, workspaceName } from "../../state/sessions";
import { createIcon } from "../icon/icon";

/** 工作区的 Git 概要，来自 Go 后端的 GitStatus。 */
export type SessionProjectInfo = {
  repository: boolean;
  branch?: string;
  detached?: boolean;
  /** 未提交的变更文件数。 */
  changes: number;
};

export type SessionRowPopoverData = {
  session: Session;
  projectInfo?: SessionProjectInfo;
  /** 本次运行已用毫秒数，只有运行中的会话才有。 */
  elapsedMs?: number;
  unread?: boolean;
};

export type SessionRowPopoverView = {
  element: HTMLElement;
  render(data: SessionRowPopoverData): void;
};

export function createSessionRowPopover(): SessionRowPopoverView {
  const element = document.createElement("div");
  element.className = "session-row-popover";
  element.setAttribute("role", "tooltip");
  element.hidden = true;

  function row(icon: "folder" | "git-branch"): HTMLElement {
    const line = document.createElement("div");
    line.className = "session-row-popover-row";
    line.append(createIcon(icon));
    return line;
  }

  function text(className: string, value: string): HTMLSpanElement {
    const span = document.createElement("span");
    span.className = className;
    span.textContent = value;
    return span;
  }

  function statusNote(data: SessionRowPopoverData): HTMLElement | null {
    const { session } = data;
    let kind = "";
    let label = "";
    if (session.state === "busy") {
      kind = "busy";
      label = data.elapsedMs === undefined
        ? "运行中"
        : `运行中 · 已用 ${formatRunElapsedWords(data.elapsedMs)}`;
    } else if (session.state === "error") {
      kind = "error";
      label = "上次运行失败 · 点开后重试";
    } else if (data.unread) {
      kind = "unread";
      label = "未读回复";
    }
    if (!kind) return null;
    const note = document.createElement("div");
    note.className = `session-row-popover-note ${kind}`;
    const dot = document.createElement("span");
    dot.className = `session-row-popover-dot ${kind}`;
    dot.setAttribute("aria-hidden", "true");
    note.append(dot, text("session-row-popover-note-text", label));
    return note;
  }

  function render(data: SessionRowPopoverData): void {
    const { session } = data;
    const head = document.createElement("div");
    head.className = "session-row-popover-head";
    head.append(
      text("session-row-popover-title", session.name || "未命名会话"),
      text("session-row-popover-time", formatRelativeTime(session.updatedAt || session.createdAt)),
    );

    const project = row("folder");
    project.append(text("session-row-popover-ellipsis", workspaceName(session.projectPath)));

    element.replaceChildren(head, project);

    const info = data.projectInfo;
    if (info?.repository) {
      const branch = row("git-branch");
      branch.append(
        text("session-row-popover-branch", info.branch || (info.detached ? "分离 HEAD" : "HEAD")),
        text(
          "session-row-popover-ellipsis",
          info.changes > 0 ? `· ${info.changes} 个未提交变更` : "· 干净",
        ),
      );
      element.append(branch);
    }

    const note = statusNote(data);
    if (note) element.append(note);
  }

  return { element, render };
}
