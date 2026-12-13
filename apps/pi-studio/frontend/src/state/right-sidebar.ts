import type { GitFileChange, GitStatus, GitViewMode, RightSidebarView } from "../models/right-sidebar";

export const rightSidebarStorageKey = "pi-studio.right-sidebar";

export const RIGHT_SIDEBAR_MIN_WIDTH = 300;
export const RIGHT_SIDEBAR_MAX_WIDTH = 640;
export const RIGHT_SIDEBAR_DEFAULT_WIDTH = 360;
export const RIGHT_SIDEBAR_COLLAPSE_THRESHOLD = 140;
export const RIGHT_SIDEBAR_MIN_WORKSPACE_RESERVE = 320;

export const rightSidebarViews: readonly RightSidebarView[] = ["changes", "files", "browser", "info"];

export const rightSidebarViewTitles: Readonly<Record<RightSidebarView, string>> = {
  changes: "变更",
  files: "文件",
  browser: "浏览器",
  info: "会话信息",
};

export type StoredRightSidebar = {
  open: boolean;
  width: number;
  view: RightSidebarView;
  gitMode: GitViewMode;
};

export function parseStoredRightSidebar(raw: string | null): StoredRightSidebar | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredRightSidebar> | null;
    if (!value || typeof value !== "object") return null;
    const width = Number(value.width);
    return {
      open: value.open === true,
      width: Number.isFinite(width) && width >= RIGHT_SIDEBAR_MIN_WIDTH && width <= RIGHT_SIDEBAR_MAX_WIDTH
        ? Math.round(width)
        : RIGHT_SIDEBAR_DEFAULT_WIDTH,
      view: isRightSidebarView(value.view) ? value.view : "changes",
      gitMode: value.gitMode === "history" ? "history" : "changes",
    };
  } catch {
    return null;
  }
}

export function serializeStoredRightSidebar(value: StoredRightSidebar): string {
  return JSON.stringify(value);
}

export function isRightSidebarView(value: unknown): value is RightSidebarView {
  return value === "changes" || value === "files" || value === "browser" || value === "info";
}

/**
 * Width the panel may take while the workspace keeps its minimum width.
 * workspaceWidth is the width the workspace has next to the panel, and
 * panelWidth the width the panel currently takes.
 */
export function rightSidebarAvailableWidth(workspaceWidth: number, panelWidth: number): number {
  const available = workspaceWidth + panelWidth - RIGHT_SIDEBAR_MIN_WORKSPACE_RESERVE;
  return Number.isFinite(available) ? Math.floor(available) : 0;
}

export function clampRightSidebarWidth(width: number, available: number): number {
  const max = Math.max(RIGHT_SIDEBAR_MIN_WIDTH, Math.min(RIGHT_SIDEBAR_MAX_WIDTH, Math.floor(available)));
  return Math.max(RIGHT_SIDEBAR_MIN_WIDTH, Math.min(max, Math.round(width)));
}

export function rightSidebarFits(available: number): boolean {
  return available >= RIGHT_SIDEBAR_MIN_WIDTH;
}

/** Clicking the active view closes the panel; any other view opens it. */
export function resolveViewToggle(
  open: boolean,
  current: RightSidebarView,
  next: RightSidebarView,
  fits: boolean,
): { open: boolean; view: RightSidebarView } {
  if (!fits) return { open: false, view: current };
  if (open && current === next) return { open: false, view: current };
  return { open: true, view: next };
}

export type GitChangeGroupId = "staged" | "changed" | "untracked";

export const gitChangeGroups: readonly { id: GitChangeGroupId; name: string }[] = [
  { id: "staged", name: "已暂存" },
  { id: "changed", name: "更改" },
  { id: "untracked", name: "未跟踪" },
];

export type GitChangeItem = {
  /** `${group}:${path}` */
  id: string;
  group: GitChangeGroupId;
  path: string;
  name: string;
  dir: string;
  status: string;
  added: number;
  removed: number;
  binary: boolean;
};

export function groupGitChanges(status: GitStatus | null): Record<GitChangeGroupId, GitChangeItem[]> {
  const groups: Record<GitChangeGroupId, GitChangeItem[]> = { staged: [], changed: [], untracked: [] };
  for (const change of status?.changes ?? []) {
    if (change.untracked) {
      groups.untracked.push(toGitChangeItem(change, "untracked", "?", change.added, change.removed));
      continue;
    }
    if (change.staged) {
      groups.staged.push(toGitChangeItem(change, "staged", change.indexStatus, change.stagedAdded, change.stagedRemoved));
    }
    if (change.unstaged) {
      groups.changed.push(toGitChangeItem(change, "changed", change.unmerged ? "U" : change.worktreeStatus, change.added, change.removed));
    }
  }
  return groups;
}

export function gitChangeCount(status: GitStatus | null): number {
  if (!status?.repository) return 0;
  return status.changes.length;
}

/** The single letter shown for a path, preferring the working tree change. */
export function gitChangeLetter(change: GitFileChange): string {
  if (change.untracked) return "?";
  if (change.unmerged) return "U";
  if (change.unstaged && change.worktreeStatus !== ".") return change.worktreeStatus;
  if (change.staged && change.indexStatus !== ".") return change.indexStatus;
  return "";
}

export function gitChangeLetters(status: GitStatus | null): Map<string, string> {
  const letters = new Map<string, string>();
  for (const change of status?.changes ?? []) {
    const letter = gitChangeLetter(change);
    if (letter) letters.set(change.path, letter);
  }
  return letters;
}

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/** Relative time for recent commits, calendar date for older ones. */
export function formatCommitTime(value: string, now = Date.now()): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return value;
  const elapsed = now - time;
  if (elapsed < minute) return "刚刚";
  if (elapsed < hour) return `${Math.floor(elapsed / minute)} 分钟前`;
  if (elapsed < day) return `${Math.floor(elapsed / hour)} 小时前`;
  if (elapsed < 7 * day) return `${Math.floor(elapsed / day)} 天前`;
  const date = new Date(time);
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const dayOfMonth = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${dayOfMonth}`;
}

export function gitStatusClass(status: string): "added" | "deleted" | "modified" | "" {
  switch (status) {
    case "A":
    case "?":
      return "added";
    case "D":
      return "deleted";
    case "":
    case ".":
      return "";
    default:
      return "modified";
  }
}

export function gitStatusTitle(status: string): string {
  switch (status) {
    case "M":
      return "已修改";
    case "A":
      return "已添加";
    case "D":
      return "已删除";
    case "R":
      return "已重命名";
    case "C":
      return "已复制";
    case "U":
      return "有冲突";
    case "?":
      return "未跟踪";
    default:
      return status;
  }
}

export function splitPath(path: string): { name: string; dir: string } {
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (separator < 0) return { name: path, dir: "" };
  return { name: path.slice(separator + 1), dir: path.slice(0, separator) };
}

/** True for a tab key that points at an absolute path, a file outside the workspace. */
export function isAbsoluteFileKey(key: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(key) || key.startsWith("\\\\");
}

/** The tab key for a file the user picked: workspace relative when the file is
 * inside the workspace root, the absolute path when it is outside. */
export function workspaceFileKey(root: string, absolutePath: string): string {
  const trimmedRoot = root.trim().replace(/[\\/]+$/, "");
  if (!trimmedRoot) return absolutePath;
  const rootPath = trimmedRoot.replace(/\\/g, "/");
  const filePath = absolutePath.replace(/\\/g, "/");
  if (filePath.length <= rootPath.length) return absolutePath;
  if (filePath.slice(0, rootPath.length).toLowerCase() !== rootPath.toLowerCase()) return absolutePath;
  if (filePath[rootPath.length] !== "/") return absolutePath;
  return filePath.slice(rootPath.length + 1);
}

export function workspaceFileIcon(name: string): "file-code" | "file-text" {
  return /\.(c|cc|cpp|cs|go|h|hpp|java|js|jsx|kt|mjs|cjs|php|py|rb|rs|sh|swift|ts|tsx|vue|svelte)$/i.test(name)
    ? "file-code"
    : "file-text";
}

/** Joins a workspace root and a workspace-relative path into a Windows path. */
export function absoluteWorkspacePath(root: string, relative: string): string {
  const base = root.replace(/[\\/]+$/, "");
  return `${base}\\${relative.replace(/\//g, "\\")}`;
}

export function openFileTab(
  tabs: readonly string[],
  active: string | null,
  path: string,
): { tabs: string[]; active: string } {
  return { tabs: tabs.includes(path) ? [...tabs] : [...tabs, path], active: path };
}

export function closeFileTab(
  tabs: readonly string[],
  active: string | null,
  path: string,
): { tabs: string[]; active: string | null } {
  const index = tabs.indexOf(path);
  if (index < 0) return { tabs: [...tabs], active };
  const next = tabs.filter((item) => item !== path);
  if (active !== path) return { tabs: next, active };
  return { tabs: next, active: next[index] ?? next[index - 1] ?? null };
}

export type BrowserPage = {
  id: number;
  title: string;
  entries: string[];
  index: number;
};

export function createBrowserPage(id: number, url: string): BrowserPage {
  const entries = url ? [url] : [];
  return { id, title: url ? browserHostTitle(url) : "新标签页", entries, index: url ? 0 : -1 };
}

export function navigateBrowserPage(page: BrowserPage, url: string): BrowserPage {
  const entries = [...page.entries.slice(0, page.index + 1), url];
  return { ...page, title: browserHostTitle(url), entries, index: entries.length - 1 };
}

export function stepBrowserPage(page: BrowserPage, delta: number): BrowserPage {
  const index = Math.max(0, Math.min(page.entries.length - 1, page.index + delta));
  const url = page.entries[index] ?? "";
  return { ...page, index, title: url ? browserHostTitle(url) : "新标签页" };
}

export function browserPageUrl(page: BrowserPage | null): string {
  if (!page || page.index < 0) return "";
  return page.entries[page.index] ?? "";
}

export function closeBrowserPage(
  pages: readonly BrowserPage[],
  activeId: number | null,
  id: number,
): { pages: BrowserPage[]; activeId: number | null } {
  const index = pages.findIndex((page) => page.id === id);
  if (index < 0) return { pages: [...pages], activeId };
  const next = pages.filter((page) => page.id !== id);
  if (activeId !== id) return { pages: next, activeId };
  return { pages: next, activeId: next[index]?.id ?? next[index - 1]?.id ?? null };
}

/** The address the browser panel shows for a workspace file. */
export function localPageUrl(absolutePath: string): string {
  const normalized = absolutePath.replaceAll("\\", "/");
  return `file:///${normalized.replace(/^\/+/, "")}`;
}

/** True for the address of a workspace file the local page service renders. */
export function isLocalPageUrl(url: string): boolean {
  return url.toLowerCase().startsWith("file://");
}

/** The Windows path behind a local page address, or an empty string. */
export function localPagePath(url: string): string {
  if (!isLocalPageUrl(url)) return "";
  try {
    return decodeURIComponent(new URL(url).pathname).replace(/^\/+/, "").replace(/\//g, "\\");
  } catch {
    return "";
  }
}

export function browserHostTitle(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Turns address bar input into an http or https URL, or null when it is not one. */
export function normalizeBrowserAddress(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(trimmed)) {
    const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
    const hostWithPort = /^[a-zA-Z0-9.-]+:\d+(?:[/?#]|$)/.test(trimmed);
    if (hasScheme && !hostWithPort) return null;
    const authority = trimmed.split(/[/?#]/)[0] ?? "";
    const host = authority.replace(/:\d+$/, "");
    const local = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
    if (!local && !host.includes(".")) return null;
    candidate = `${local ? "http" : "https"}://${trimmed}`;
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.href;
  } catch {
    return null;
  }
}

function toGitChangeItem(
  change: GitFileChange,
  group: GitChangeGroupId,
  status: string,
  added: number,
  removed: number,
): GitChangeItem {
  const { name, dir } = splitPath(change.path);
  return {
    id: `${group}:${change.path}`,
    group,
    path: change.path,
    name,
    dir,
    status,
    added,
    removed,
    binary: change.binary === true,
  };
}
