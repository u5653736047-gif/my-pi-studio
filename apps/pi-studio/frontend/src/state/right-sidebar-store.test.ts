import type {
  BrowserPageInfo,
  GitCommitFile,
  GitDiff,
  GitHistory,
  GitStatus,
  LocalPageInfo,
  WorkspaceFileContent,
  WorkspaceFiles,
  WorkspaceFileWrite,
} from "../models/right-sidebar";
import { RightSidebarStore, type RightSidebarDataSource } from "./right-sidebar-store";

type Deferred<T> = {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function resolveNext<T>(queue: Deferred<T>[], value: T): void {
  const next = queue.shift();
  if (!next) throw new Error("no pending request to resolve");
  next.resolve(value);
}

function rejectNext<T>(queue: Deferred<T>[], reason: unknown): void {
  const next = queue.shift();
  if (!next) throw new Error("no pending request to reject");
  next.reject(reason);
}

type RequestName = "status" | "diff" | "history" | "commitFiles" | "files" | "content" | "external" | "probe" | "local" | "pick" | "write";

class FakeSource implements RightSidebarDataSource {
  readonly status: Deferred<GitStatus>[] = [];
  readonly diff: Deferred<GitDiff>[] = [];
  readonly history: Deferred<GitHistory>[] = [];
  readonly commitFiles: Deferred<GitCommitFile[]>[] = [];
  readonly files: Deferred<WorkspaceFiles>[] = [];
  readonly content: Deferred<WorkspaceFileContent>[] = [];
  readonly external: Deferred<WorkspaceFileContent>[] = [];
  readonly probe: Deferred<BrowserPageInfo>[] = [];
  readonly local: Deferred<LocalPageInfo>[] = [];
  readonly write: Deferred<WorkspaceFileWrite>[] = [];
  picked = "";
  readonly calls: Record<RequestName, number> = {
    status: 0,
    diff: 0,
    history: 0,
    commitFiles: 0,
    files: 0,
    content: 0,
    external: 0,
    probe: 0,
    local: 0,
    pick: 0,
    write: 0,
  };

  private take<T>(queue: Deferred<T>[], name: RequestName): Promise<T> {
    this.calls[name] += 1;
    const next = deferred<T>();
    queue.push(next);
    return next.promise;
  }

  gitStatus(): Promise<GitStatus> {
    return this.take(this.status, "status");
  }

  gitDiff(): Promise<GitDiff> {
    return this.take(this.diff, "diff");
  }

  gitHistory(): Promise<GitHistory> {
    return this.take(this.history, "history");
  }

  gitCommitFiles(): Promise<GitCommitFile[]> {
    return this.take(this.commitFiles, "commitFiles");
  }

  listWorkspaceFiles(): Promise<WorkspaceFiles> {
    return this.take(this.files, "files");
  }

  readWorkspaceFile(): Promise<WorkspaceFileContent> {
    return this.take(this.content, "content");
  }

  writeWorkspaceFile(): Promise<WorkspaceFileWrite> {
    return this.take(this.write, "write");
  }

  pickWorkspaceFile(): Promise<string> {
    this.calls.pick += 1;
    return Promise.resolve(this.picked);
  }

  readExternalFile(): Promise<WorkspaceFileContent> {
    return this.take(this.external, "external");
  }

  probeBrowserPage(): Promise<BrowserPageInfo> {
    return this.take(this.probe, "probe");
  }

  probeLocalPage(): Promise<LocalPageInfo> {
    return this.take(this.local, "local");
  }
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function status(branch: string, path: string): GitStatus {
  return {
    repository: true,
    root: "D:\\repo",
    branch,
    ahead: 0,
    behind: 0,
    added: 1,
    removed: 0,
    changes: [
      {
        path,
        indexStatus: ".",
        worktreeStatus: "M",
        staged: false,
        unstaged: true,
        untracked: false,
        stagedAdded: 0,
        stagedRemoved: 0,
        added: 1,
        removed: 0,
      },
    ],
  };
}

const source = new FakeSource();
const store = new RightSidebarStore(source);
let notifications = 0;
store.subscribe(() => {
  notifications += 1;
});

assertEqual(source.calls.status, 0, "does not load anything without a workspace");
assertEqual(store.snapshot().open, false, "starts closed");
assertEqual(store.workspaceFilePath("src/a.ts"), "src/a.ts", "keeps the relative path without a workspace");

store.setProjectPath("D:\\repo");
assertEqual(source.calls.status, 1, "loads git status when the workspace changes");
resolveNext(source.status, status("main", "src/a.ts"));
await flush();
assertEqual(store.snapshot().git.status?.branch, "main", "stores the loaded status");
assertEqual(store.snapshot().git.loading, false, "clears the loading flag");
assertEqual(notifications > 0, true, "notifies subscribers");
assertEqual(store.workspaceFilePath("src/a.ts"), "D:\\repo\\src\\a.ts", "builds an absolute path from the workspace");

store.setProjectPath("D:\\other");
assertEqual(source.calls.status, 2, "requests the status of the new workspace");
assertEqual(store.snapshot().git.status, null, "drops the status of the previous workspace");
resolveNext(source.status, status("next", "src/b.ts"));
await flush();
assertEqual(store.snapshot().git.status?.branch, "next", "stores the status of the new workspace");

store.setProjectPath("D:\\repo");
store.setProjectPath("D:\\other");
assertEqual(source.calls.status, 4, "requests the status of both workspaces");
resolveNext(source.status, status("stale", "src/c.ts"));
await flush();
assertEqual(store.snapshot().git.status, null, "ignores a response for a workspace that was replaced");
resolveNext(source.status, status("other", "src/d.ts"));
await flush();
assertEqual(store.snapshot().git.status?.branch, "other", "stores the status of the current workspace");

store.setProjectPath("D:\\repo");
resolveNext(source.status, status("main", "src/a.ts"));
await flush();

store.toggleView("changes");
assertEqual(store.snapshot().open, true, "opens the panel");
assertEqual(source.calls.status, 6, "refreshes the status when the panel opens");
resolveNext(source.status, status("main", "src/a.ts"));
await flush();

store.toggleChange("changed:src/a.ts");
assertEqual(source.calls.diff, 1, "requests the diff of an expanded change");
resolveNext(source.diff, { path: "src/a.ts", diff: "@@ -1 +1 @@\n-a\n+b\n", truncated: false, binary: false });
await flush();
assertEqual(store.snapshot().git.diffs["changed:src/a.ts"]?.diff?.path, "src/a.ts", "stores the loaded diff");

store.refresh();
assertEqual(source.calls.status, 7, "refresh requests the status again");
resolveNext(source.status, status("main", "src/a.ts"));
await flush();
assertEqual(source.calls.diff, 2, "refresh reloads the diffs of expanded changes");
resolveNext(source.diff, { path: "src/a.ts", diff: "", truncated: false, binary: false });
await flush();
assertEqual(store.snapshot().git.diffs["changed:src/a.ts"]?.diff?.diff, "", "replaces the diff after a refresh");

store.toggleChange("changed:src/a.ts");
assertEqual(store.snapshot().git.expanded.length, 0, "collapses an expanded change");
assertEqual(source.calls.diff, 2, "does not request the diff again");

store.toggleView("changes");
assertEqual(store.snapshot().open, false, "closes the panel on the active view");
store.toggleView("browser");
assertEqual(store.snapshot().open, true, "opens the panel on another view");
assertEqual(store.snapshot().view, "browser", "switches the view");
assertEqual(source.calls.status, 8, "refreshes the status when the panel opens again");
resolveNext(source.status, status("main", "src/a.ts"));
await flush();

store.close();
store.setAvailableWidth(200);
assertEqual(store.snapshot().fits, false, "does not fit on a narrow window");
store.toggleView("changes");
assertEqual(store.snapshot().open, false, "stays closed when the panel does not fit");
assertEqual(source.calls.status, 8, "does not load anything while it does not fit");
store.setAvailableWidth(900);
assertEqual(store.snapshot().fits, true, "fits again on a wide window");
assertEqual(store.snapshot().width, 360, "keeps the chosen width");
store.toggleView("changes");
assertEqual(store.snapshot().open, true, "opens once it fits");
resolveNext(source.status, status("main", "src/a.ts"));
await flush();

store.openUrl("https://example.com/");
assertEqual(store.snapshot().browser.pages.length, 1, "opens a page when no page is active");
assertEqual(store.snapshot().browser.activePageId, 1, "activates the new page");
assertEqual(source.calls.probe, 1, "probes the opened address");
resolveNext(source.probe, { url: "https://example.com/", title: "Example", frameable: true });
await flush();
assertEqual(store.snapshot().browser.pages[0]?.title, "Example", "uses the probed title");

assertEqual(store.navigate("not a url"), false, "rejects an invalid address");
assertEqual(store.snapshot().browser.message.length > 0, true, "explains an invalid address");
assertEqual(store.navigate("localhost:5173"), true, "accepts a local address");
assertEqual(store.snapshot().browser.pages[0]?.entries.length, 2, "keeps the navigation history of the page");
assertEqual(source.calls.probe, 2, "probes the new address");
resolveNext(source.probe, { url: "http://localhost:5173/", title: "Local", frameable: false, reason: "x-frame-options" });
await flush();
assertEqual(store.snapshot().browser.probes["http://localhost:5173/"]?.frameable, false, "stores the probe result");

store.stepPage(-1);
assertEqual(store.snapshot().browser.pages[0]?.index, 0, "steps back");
assertEqual(store.snapshot().browser.pages[0]?.title, "Example", "keeps the probed title when stepping back");
assertEqual(source.calls.probe, 2, "does not probe a known address again");
store.stepPage(-1);
assertEqual(store.snapshot().browser.pages[0]?.index, 0, "stops at the first entry");

store.reportPageLoaded(1, "https://example.com/other");
assertEqual(store.snapshot().browser.pages[0]?.entries.length, 2, "drops the forward entry after a navigation in the frame");
assertEqual(store.snapshot().browser.pages[0]?.index, 1, "records the address reached in the frame");
assertEqual(source.calls.probe, 3, "probes the address reached in the frame");
store.reportPageLoaded(1, "https://example.com/other");
assertEqual(store.snapshot().browser.pages[0]?.entries.length, 2, "ignores a repeated load report");
assertEqual(source.calls.probe, 3, "does not probe the same address again");

store.newPage();
assertEqual(store.snapshot().browser.pages.length, 2, "adds a page");
assertEqual(store.snapshot().browser.activePageId, 2, "activates the new page");
store.closePage(2);
assertEqual(store.snapshot().browser.activePageId, 1, "falls back to the remaining page");

store.openLocalFile("docs/report.html");
assertEqual(store.snapshot().view, "browser", "shows the browser panel for a local page");
assertEqual(store.snapshot().open, true, "opens the panel for a local page");
assertEqual(
  store.snapshot().browser.pages.at(-1)?.entries.at(-1),
  "file:///D:/repo/docs/report.html",
  "addresses a workspace file with a file url",
);
assertEqual(source.calls.local, 1, "asks the local page service for the file");
resolveNext(source.local, {
  url: "http://127.0.0.1:9000/token/docs/report.html",
  baseUrl: "http://127.0.0.1:9000/token/",
  exists: true,
  title: "周报",
  modTime: 5,
});
await flush();
const localProbe = store.snapshot().browser.probes["file:///D:/repo/docs/report.html"];
assertEqual(localProbe?.src, "http://127.0.0.1:9000/token/docs/report.html", "uses the loopback address in the frame");
assertEqual(localProbe?.frameable, true, "frames an existing workspace file");
assertEqual(localProbe?.missing, false, "marks an existing file present");
assertEqual(store.snapshot().browser.pages.at(-1)?.title, "周报", "uses the page title");

store.reloadPage();
assertEqual(source.calls.local, 2, "probes a local page again on reload");
resolveNext(source.local, {
  url: "http://127.0.0.1:9000/token/docs/report.html",
  baseUrl: "http://127.0.0.1:9000/token/",
  exists: false,
  title: "",
  modTime: 0,
});
await flush();
const missingProbe = store.snapshot().browser.probes["file:///D:/repo/docs/report.html"];
assertEqual(missingProbe?.missing, true, "marks a file that left the disk");
assertEqual(missingProbe?.frameable, false, "stops framing a missing file");
assertEqual(missingProbe?.title, "report.html", "falls back to the file name");

store.toggleView("files");
assertEqual(source.calls.files, 1, "loads the file list when the files view opens");
resolveNext(source.files, { root: "D:\\repo", git: true, paths: ["src/a.ts", "README.md"], truncated: false });
await flush();
assertEqual(store.snapshot().files.paths.length, 2, "stores the file list");

store.openFile("src/a.ts");
assertEqual(store.snapshot().files.tabs.join(","), "src/a.ts", "opens a file tab");
assertEqual(store.snapshot().files.activeFile, "src/a.ts", "activates the opened file");
assertEqual(store.snapshot().files.openFolders.join(","), "src", "expands the folders of the opened file");
assertEqual(source.calls.content, 1, "reads the opened file");
resolveNext(source.content, { path: "src/a.ts", size: 3, text: "a\nb\n", binary: false, truncated: false, modTime: 10 });
await flush();
assertEqual(store.snapshot().files.contents["src/a.ts"]?.content?.text, "a\nb\n", "stores the file content");

store.openFile("src/a.ts");
assertEqual(source.calls.content, 1, "does not read an open file again");
store.reloadFile("src/a.ts");
assertEqual(source.calls.content, 2, "reads the file again on reload");
resolveNext(source.content, { path: "src/a.ts", size: 3, text: "a\nc\n", binary: false, truncated: false, modTime: 20 });
await flush();
assertEqual(store.snapshot().files.contents["src/a.ts"]?.content?.text, "a\nc\n", "replaces the file content on reload");

store.openFile("README.md");
assertEqual(source.calls.content, 3, "reads the second file");
rejectNext(source.content, new Error("read failed"));
await flush();
assertEqual(store.snapshot().files.contents["README.md"]?.error, "read failed", "stores a read error");
store.closeFileTab("src/a.ts");
assertEqual(store.snapshot().files.tabs.join(","), "README.md", "closes a file tab");
store.closeFileTab("README.md");
assertEqual(store.snapshot().files.activeFile, null, "falls back to the tree when the last tab closes");

store.togglePreview("README.md");
assertEqual(store.snapshot().files.preview.join(","), "README.md", "switches a file into the preview");
store.togglePreview("README.md");
assertEqual(store.snapshot().files.preview.length, 0, "switches the preview back off");

// A file the user picked outside the workspace opens as an absolute tab.
const foldersBefore = store.snapshot().files.openFolders.join(",");
source.picked = "D:\\outside\\notes.md";
await store.openPickedFile();
await flush();
assertEqual(source.calls.pick, 1, "asks the user for a file");
assertEqual(store.snapshot().files.tabs.join(","), "D:\\outside\\notes.md", "opens the picked file as a tab");
assertEqual(store.snapshot().files.openFolders.join(","), foldersBefore, "does not expand folders for a file outside the workspace");
assertEqual(source.calls.external, 1, "reads the picked file as an external file");
resolveNext(source.external, { path: "D:\\outside\\notes.md", size: 3, text: "a\nb\n", binary: false, truncated: false, modTime: 30 });
await flush();
assertEqual(store.snapshot().files.contents["D:\\outside\\notes.md"]?.content?.text, "a\nb\n", "stores the content of the picked file");
assertEqual(store.workspaceFilePath("D:\\outside\\notes.md"), "D:\\outside\\notes.md", "keeps an absolute file path");

// A file the user picked inside the workspace opens as a relative tab.
source.picked = "D:\\repo\\docs\\plan.md";
await store.openPickedFile();
await flush();
assertEqual(store.snapshot().files.tabs.join(","), "D:\\outside\\notes.md,docs/plan.md", "opens a picked workspace file as a relative tab");
assertEqual(source.calls.content, 4, "reads a picked workspace file as a workspace file");

store.setGitMode("history");
assertEqual(source.calls.history, 1, "loads the history when the history view opens");
resolveNext(source.history, {
  repository: true,
  branch: "main",
  commits: [{ hash: "aaa", shortHash: "aaa", parents: [], author: "A", date: "2026-01-01", subject: "first" }],
});
await flush();
assertEqual(store.snapshot().history.commits.length, 1, "stores the commits");
store.toggleCommit("aaa");
assertEqual(source.calls.commitFiles, 1, "loads the files of an expanded commit");
resolveNext(source.commitFiles, [{ path: "src/a.ts", status: "M" }]);
await flush();
assertEqual(store.snapshot().history.files["aaa"]?.files.length, 1, "stores the files of a commit");
store.setGitMode("changes");
store.setGitMode("history");
assertEqual(source.calls.history, 1, "does not load the history again");

store.setProjectPath("");
assertEqual(store.snapshot().git.status, null, "drops the status without a workspace");
assertEqual(store.snapshot().files.paths.length, 0, "drops the file list without a workspace");
assertEqual(store.snapshot().history.commits.length, 0, "drops the history without a workspace");
assertEqual(store.snapshot().browser.pages.length, 1, "keeps the browser pages without a workspace");

store.toggleView("browser");
assertEqual(source.calls.files, 1, "does not load files without a workspace");

assertEqual(
  new RightSidebarStore(new FakeSource(), { open: true, width: 420, view: "files", gitMode: "history" }).snapshot().view,
  "files",
  "restores a stored view",
);

// A restored panel must load what its stored view shows.
const restoredSource = new FakeSource();
const restored = new RightSidebarStore(restoredSource, { open: true, width: 360, view: "changes", gitMode: "history" });
restored.setProjectPath("D:\\repo");
assertEqual(restoredSource.calls.status, 1, "loads the status of a restored panel");
assertEqual(restoredSource.calls.history, 1, "loads the history of a restored history view");
assertEqual(restoredSource.calls.files, 0, "does not load files for a restored history view");

const restoredFilesSource = new FakeSource();
const restoredFiles = new RightSidebarStore(restoredFilesSource, { open: true, width: 360, view: "files", gitMode: "changes" });
restoredFiles.setProjectPath("D:\\repo");
assertEqual(restoredFilesSource.calls.files, 1, "loads files for a restored file view");
assertEqual(restoredFilesSource.calls.history, 0, "does not load the history for a restored file view");


// Fullscreen is a view state that is never written to the settings.
const fullscreenStore = new RightSidebarStore(new FakeSource());
assertEqual(fullscreenStore.snapshot().fullscreen, false, "starts without the fullscreen overlay");
fullscreenStore.setFullscreen(true);
assertEqual(fullscreenStore.snapshot().fullscreen, true, "shows the panel as an overlay");
fullscreenStore.toggleFullscreen();
assertEqual(fullscreenStore.snapshot().fullscreen, false, "puts the panel back");
fullscreenStore.setFullscreen(true);
fullscreenStore.close();
assertEqual(fullscreenStore.snapshot().fullscreen, false, "leaves the overlay when the panel closes");
fullscreenStore.toggleView("changes");
fullscreenStore.setFullscreen(true);
fullscreenStore.toggleView("changes");
assertEqual(fullscreenStore.snapshot().open, false, "closes the panel on the active view");

// Editing: a dirty tab keeps its buffer, locks stop writes, a save updates the content.
const editSource = new FakeSource();
const editStore = new RightSidebarStore(editSource);
editStore.setProjectPath("D:\\repo");
resolveNext(editSource.status, status("main", "src/a.ts"));
await flush();
editStore.openFile("src/a.ts");
resolveNext(editSource.content, { path: "src/a.ts", size: 4, text: "a\nb\n", binary: false, truncated: false, modTime: 10 });
await flush();
assertEqual(editStore.isFileEditable("src/a.ts"), true, "a workspace file is editable");
assertEqual(editStore.isFileEditable("D:\\outside\\notes.md"), false, "a file outside the workspace is read-only");

editStore.setDirty("src/a.ts", true);
assertEqual(editStore.hasDirtyFiles(), true, "reports unsaved edits");
editStore.reloadFile("src/a.ts");
assertEqual(editSource.calls.content, 1, "keeps the buffer of a dirty tab on reload");
editStore.reloadFile("src/a.ts", true);
assertEqual(editSource.calls.content, 2, "reloads a dirty tab when forced");
resolveNext(editSource.content, { path: "src/a.ts", size: 4, text: "a\nb\n", binary: false, truncated: false, modTime: 11 });
await flush();

editStore.setAgentLocked(true);
assertEqual(editStore.isFileEditable("src/a.ts"), false, "locks writes while an Agent works");
editStore.setAgentLocked(false);
editStore.toggleLock("src/a.ts");
assertEqual(editStore.isFileEditable("src/a.ts"), false, "a manual lock stops editing");
editStore.toggleLock("src/a.ts");
assertEqual(editStore.isFileEditable("src/a.ts"), true, "unlocking allows editing again");

const saving = editStore.saveFile("src/a.ts", "a\nc\n");
resolveNext(editSource.write, { path: "src/a.ts", size: 4, modTime: 20, conflict: false });
const saved = await saving;
assertEqual(saved.conflict, false, "saves a file that did not change");
assertEqual(editStore.snapshot().files.contents["src/a.ts"]?.content?.text, "a\nc\n", "stores the written text");
assertEqual(editStore.snapshot().files.contents["src/a.ts"]?.content?.modTime, 20, "stores the new modification time");
assertEqual(editStore.hasDirtyFiles(), false, "clears the unsaved flag after a save");

const conflicting = editStore.saveFile("src/a.ts", "mine\n");
resolveNext(editSource.write, { path: "src/a.ts", size: 9, modTime: 30, conflict: true });
const conflict = await conflicting;
assertEqual(conflict.conflict, true, "reports a file that changed on disk");
assertEqual(editStore.snapshot().files.contents["src/a.ts"]?.content?.text, "a\nc\n", "keeps the content after a conflict");
assertEqual(fullscreenStore.snapshot().fullscreen, false, "leaves the overlay when the view toggle closes the panel");
const retrySource = new FakeSource();
const retryStore = new RightSidebarStore(retrySource);
retryStore.openUrl("https://down.example/");
assertEqual(retrySource.calls.probe, 1, "probes a newly opened address");
resolveNext(retrySource.probe, { url: "https://down.example/", title: "", frameable: true, reason: "无法连接：offline" });
await flush();
assertEqual(retryStore.snapshot().browser.probes["https://down.example/"]?.reason, "无法连接：offline", "keeps the connection failure reason");
retryStore.reloadPage();
assertEqual(retrySource.calls.probe, 2, "probes a failed address again on reload");
assertEqual(retryStore.snapshot().browser.probes["https://down.example/"]?.loading, true, "marks the retry as loading");
resolveNext(retrySource.probe, { url: "https://down.example/", title: "Recovered", frameable: true });
await flush();
assertEqual(retryStore.snapshot().browser.probes["https://down.example/"]?.reason, "", "clears the failure reason after a retry succeeds");
assertEqual(retryStore.snapshot().browser.probes["https://down.example/"]?.title, "Recovered", "uses the title from the retry");
retryStore.reloadPage();
assertEqual(retrySource.calls.probe, 2, "reloads a working page without probing again");
console.log("right sidebar store tests passed");
