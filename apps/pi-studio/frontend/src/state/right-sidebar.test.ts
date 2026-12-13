import {
  absoluteWorkspacePath,
  browserPageUrl,
  clampRightSidebarWidth,
  closeBrowserPage,
  closeFileTab,
  createBrowserPage,
  formatCommitTime,
  gitChangeCount,
  gitChangeLetter,
  gitChangeLetters,
  gitStatusClass,
  groupGitChanges,
  isAbsoluteFileKey,
  isLocalPageUrl,
  localPagePath,
  localPageUrl,
  navigateBrowserPage,
  normalizeBrowserAddress,
  openFileTab,
  parseStoredRightSidebar,
  resolveViewToggle,
  rightSidebarAvailableWidth,
  rightSidebarFits,
  RIGHT_SIDEBAR_DEFAULT_WIDTH,
  splitPath,
  stepBrowserPage,
  workspaceFileIcon,
  workspaceFileKey,
} from "./right-sidebar";
import type { GitFileChange, GitStatus } from "../models/right-sidebar";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertDeepEqual(actual: unknown, expected: unknown, message: string): void {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) throw new Error(`${message}: expected ${right}, got ${left}`);
}

assertEqual(parseStoredRightSidebar(null), null, "handles missing stored value");
assertEqual(parseStoredRightSidebar("not json"), null, "handles broken stored value");
assertDeepEqual(
  parseStoredRightSidebar('{"open":true,"width":420,"view":"files","gitMode":"history"}'),
  { open: true, width: 420, view: "files", gitMode: "history" },
  "parses a complete stored value",
);
assertDeepEqual(
  parseStoredRightSidebar('{"open":"yes","width":9000,"view":"other","gitMode":"other"}'),
  { open: false, width: RIGHT_SIDEBAR_DEFAULT_WIDTH, view: "changes", gitMode: "changes" },
  "falls back for invalid fields",
);

assertEqual(rightSidebarAvailableWidth(900, 360), 940, "adds the panel width to the workspace width");
assertEqual(rightSidebarAvailableWidth(400, 360), 440, "reserves the workspace minimum");
assertEqual(rightSidebarAvailableWidth(200, 360), 240, "reports less than the panel needs on a narrow window");

assertEqual(clampRightSidebarWidth(100, 900), 300, "clamps below the minimum");
assertEqual(clampRightSidebarWidth(500, 400), 400, "clamps to the available width");
assertEqual(clampRightSidebarWidth(500, 200), 300, "never goes below the minimum");
assertEqual(clampRightSidebarWidth(360.6, 900), 361, "rounds the width");

assertEqual(rightSidebarFits(300), true, "fits at the minimum width");
assertEqual(rightSidebarFits(299), false, "does not fit below the minimum width");

assertDeepEqual(resolveViewToggle(true, "changes", "changes", true), { open: false, view: "changes" }, "closes on the active view");
assertDeepEqual(resolveViewToggle(true, "changes", "files", true), { open: true, view: "files" }, "switches view while open");
assertDeepEqual(resolveViewToggle(false, "changes", "browser", true), { open: true, view: "browser" }, "opens on any view while closed");
assertDeepEqual(resolveViewToggle(false, "changes", "changes", false), { open: false, view: "changes" }, "stays closed when it does not fit");

function change(overrides: Partial<GitFileChange> & Pick<GitFileChange, "path">): GitFileChange {
  return {
    indexStatus: ".",
    worktreeStatus: ".",
    staged: false,
    unstaged: false,
    untracked: false,
    stagedAdded: 0,
    stagedRemoved: 0,
    added: 0,
    removed: 0,
    ...overrides,
  };
}

const status: GitStatus = {
  repository: true,
  branch: "main",
  ahead: 0,
  behind: 0,
  added: 9,
  removed: 2,
  changes: [
    change({ path: "src/a.ts", indexStatus: "M", worktreeStatus: "M", staged: true, unstaged: true, stagedAdded: 2, stagedRemoved: 1, added: 4, removed: 1 }),
    change({ path: "README.md", indexStatus: "A", staged: true, stagedAdded: 3 }),
    change({ path: "docs/new.md", worktreeStatus: "?", untracked: true, added: 2 }),
    change({ path: "src/b.ts", worktreeStatus: "M", unstaged: true, unmerged: true, added: 0, removed: 1 }),
  ],
};

const groups = groupGitChanges(status);
assertDeepEqual(
  groups.staged.map((item) => [item.id, item.status, item.added, item.removed]),
  [
    ["staged:src/a.ts", "M", 2, 1],
    ["staged:README.md", "A", 3, 0],
  ],
  "splits staged changes",
);
assertDeepEqual(
  groups.changed.map((item) => [item.id, item.status, item.added, item.removed]),
  [
    ["changed:src/a.ts", "M", 4, 1],
    ["changed:src/b.ts", "U", 0, 1],
  ],
  "splits unstaged changes and marks conflicts",
);
assertDeepEqual(
  groups.untracked.map((item) => [item.id, item.status, item.name, item.dir]),
  [["untracked:docs/new.md", "?", "new.md", "docs"]],
  "splits untracked files",
);
assertEqual(groupGitChanges(null).changed.length, 0, "handles a missing status");
assertEqual(gitChangeCount(status), 4, "counts changed files");
assertEqual(gitChangeCount(null), 0, "counts nothing without a status");

assertEqual(gitChangeLetter(status.changes[0]!), "M", "prefers the working tree letter");
assertEqual(gitChangeLetter(status.changes[1]!), "A", "uses the staged letter when only the index changed");
assertEqual(gitChangeLetter(status.changes[2]!), "?", "marks untracked files");
assertEqual(gitChangeLetter(status.changes[3]!), "U", "marks conflicts");
assertEqual(gitChangeLetter(change({ path: "clean.ts" })), "", "has no letter without a change");
assertEqual(gitChangeLetters(status).get("src/b.ts"), "U", "maps paths to letters");
assertEqual(gitChangeLetters(null).size, 0, "maps nothing without a status");

const now = Date.parse("2026-12-11T12:00:00Z");
assertEqual(formatCommitTime("2026-12-11T11:59:30Z", now), "刚刚", "formats the last minute");
assertEqual(formatCommitTime("2026-12-11T11:30:00Z", now), "30 分钟前", "formats minutes");
assertEqual(formatCommitTime("2026-12-11T09:00:00Z", now), "3 小时前", "formats hours");
assertEqual(formatCommitTime("2026-12-09T12:00:00Z", now), "2 天前", "formats days");
assertEqual(formatCommitTime("2026-11-01T08:30:00Z", now).startsWith("2026-"), true, "formats older commits as a date");
assertEqual(formatCommitTime("not a date", now), "not a date", "keeps an unparsable value");

assertEqual(gitStatusClass("A"), "added", "treats added as added");
assertEqual(gitStatusClass("?"), "added", "treats untracked as added");
assertEqual(gitStatusClass("D"), "deleted", "treats deleted as deleted");
assertEqual(gitStatusClass("M"), "modified", "treats modified as modified");
assertEqual(gitStatusClass("."), "", "treats unchanged as plain");

assertDeepEqual(splitPath("a/b/c.ts"), { name: "c.ts", dir: "a/b" }, "splits a nested path");
assertEqual(isAbsoluteFileKey("C:\\repo\\a.md"), true, "an absolute windows path is an absolute key");
assertEqual(isAbsoluteFileKey("src/a.md"), false, "a workspace relative path is not an absolute key");
assertEqual(isAbsoluteFileKey("\\\\server\\share\\a.md"), true, "a UNC path is an absolute key");

assertEqual(workspaceFileKey("D:\\repo", "D:\\repo\\src\\a.md"), "src/a.md", "makes a file inside the workspace relative");
assertEqual(workspaceFileKey("D:\\repo\\", "d:/repo/src/a.md"), "src/a.md", "keeps a workspace file relative with forward slashes");
assertEqual(workspaceFileKey("D:\\repo", "D:\\other\\a.md"), "D:\\other\\a.md", "keeps a file outside the workspace absolute");
assertEqual(workspaceFileKey("D:\\repo", "D:\\repo2\\a.md"), "D:\\repo2\\a.md", "does not read a sibling folder as part of the workspace");
assertEqual(workspaceFileKey("", "D:\\other\\a.md"), "D:\\other\\a.md", "keeps the path absolute without a workspace root");

assertDeepEqual(splitPath("D:\\repo\\src\\a.md"), { name: "a.md", dir: "D:\\repo\\src" }, "splits a windows path");
assertDeepEqual(splitPath("c.ts"), { name: "c.ts", dir: "" }, "splits a root path");

assertEqual(workspaceFileIcon("main.go"), "file-code", "uses the code icon for source files");
assertEqual(workspaceFileIcon("notes.md"), "file-text", "uses the text icon for other files");
assertEqual(absoluteWorkspacePath("D:\\repo\\", "src/a.ts"), "D:\\repo\\src\\a.ts", "joins a Windows root with a relative path");

const opened = openFileTab(["a.ts"], "a.ts", "b.ts");
assertDeepEqual(opened, { tabs: ["a.ts", "b.ts"], active: "b.ts" }, "opens a new file tab");
assertDeepEqual(openFileTab(["a.ts", "b.ts"], "a.ts", "b.ts"), { tabs: ["a.ts", "b.ts"], active: "b.ts" }, "reuses an open file tab");
assertDeepEqual(closeFileTab(["a.ts", "b.ts", "c.ts"], "b.ts", "b.ts"), { tabs: ["a.ts", "c.ts"], active: "c.ts" }, "activates the tab to the right after closing");
assertDeepEqual(closeFileTab(["a.ts", "b.ts"], "b.ts", "b.ts"), { tabs: ["a.ts"], active: "a.ts" }, "activates the tab to the left when closing the last tab");
assertDeepEqual(closeFileTab(["a.ts"], "a.ts", "a.ts"), { tabs: [], active: null }, "falls back to the tree when the last tab closes");
assertDeepEqual(closeFileTab(["a.ts", "b.ts"], "a.ts", "b.ts"), { tabs: ["a.ts"], active: "a.ts" }, "keeps the active tab when closing another tab");

const page = createBrowserPage(1, "https://example.com/");
assertDeepEqual(page, { id: 1, title: "example.com", entries: ["https://example.com/"], index: 0 }, "creates a page at its first entry");
assertEqual(createBrowserPage(2, "").index, -1, "creates an empty page without entries");
const second = navigateBrowserPage(page, "https://example.com/docs");
assertDeepEqual(second.entries, ["https://example.com/", "https://example.com/docs"], "appends a navigation entry");
const back = stepBrowserPage(second, -1);
assertEqual(browserPageUrl(back), "https://example.com/", "steps back to the first entry");
assertEqual(stepBrowserPage(back, -1).index, 0, "stops at the first entry");
assertEqual(stepBrowserPage(second, 1).index, 1, "stops at the last entry");
const other = createBrowserPage(2, "https://other.example/");
assertDeepEqual(
  closeBrowserPage([page, other], 1, 1),
  { pages: [other], activeId: 2 },
  "activates the page to the right after closing",
);
assertDeepEqual(
  closeBrowserPage([page], 1, 1),
  { pages: [], activeId: null },
  "falls back to the home page when the last page closes",
);

assertEqual(normalizeBrowserAddress("example.com"), "https://example.com/", "adds https to a domain");
assertEqual(normalizeBrowserAddress("localhost:5173/app"), "http://localhost:5173/app", "adds http to a local address");
assertEqual(normalizeBrowserAddress("http://127.0.0.1:8080"), "http://127.0.0.1:8080/", "keeps a local http address");
assertEqual(normalizeBrowserAddress("https://example.com/a?b=1"), "https://example.com/a?b=1", "keeps an https address");
assertEqual(normalizeBrowserAddress("javascript:alert(1)"), null, "rejects script addresses");
assertEqual(normalizeBrowserAddress("file:///C:/Windows"), null, "rejects file addresses");
assertEqual(normalizeBrowserAddress("not a url"), null, "rejects text with spaces");
assertEqual(normalizeBrowserAddress("word"), null, "rejects a bare word");
assertEqual(normalizeBrowserAddress(""), null, "rejects an empty address");

assertEqual(localPageUrl("D:\\repo\\docs\\report.html"), "file:///D:/repo/docs/report.html", "builds a file address");
assertEqual(isLocalPageUrl("file:///D:/repo/a.html"), true, "recognizes a local page address");
assertEqual(isLocalPageUrl("https://example.com/"), false, "keeps a remote address remote");
assertEqual(localPagePath("file:///D:/repo/docs/report.html"), "D:\\repo\\docs\\report.html", "reads the path behind a local address");
assertEqual(localPagePath("https://example.com/"), "", "reads no path from a remote address");
assertEqual(
  localPagePath(localPageUrl("D:\\repo\\周报 改动.html")),
  "D:\\repo\\周报 改动.html",
  "keeps a path with non ascii characters and a space",
);

console.log("right sidebar state tests passed");
