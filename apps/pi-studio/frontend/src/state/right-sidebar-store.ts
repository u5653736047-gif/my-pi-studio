import { errorText } from "../lib/errors";
import type {
  BrowserPageInfo,
  GitCommit,
  GitCommitFile,
  GitDiff,
  GitHistory,
  GitStatus,
  GitViewMode,
  LocalPageInfo,
  RightSidebarView,
  WorkspaceFileContent,
  WorkspaceFiles,
  WorkspaceFileWrite,
} from "../models/right-sidebar";
import { ancestorFolderPaths } from "./file-tree";
import {
  absoluteWorkspacePath,
  browserHostTitle,
  browserPageUrl,
  clampRightSidebarWidth,
  closeBrowserPage,
  closeFileTab,
  createBrowserPage,
  isAbsoluteFileKey,
  isLocalPageUrl,
  localPagePath,
  localPageUrl,
  navigateBrowserPage,
  normalizeBrowserAddress,
  openFileTab,
  parseStoredRightSidebar,
  resolveViewToggle,
  rightSidebarFits,
  rightSidebarStorageKey,
  serializeStoredRightSidebar,
  splitPath,
  stepBrowserPage,
  workspaceFileKey,
  type BrowserPage,
  type GitChangeGroupId,
  type StoredRightSidebar,
} from "./right-sidebar";

export const gitHistoryLimit = 200;

const recentLimit = 8;

export type RightSidebarDataSource = {
  gitStatus(projectPath: string): Promise<GitStatus>;
  gitDiff(projectPath: string, path: string, staged: boolean): Promise<GitDiff>;
  gitHistory(projectPath: string, limit: number): Promise<GitHistory>;
  gitCommitFiles(projectPath: string, hash: string): Promise<GitCommitFile[]>;
  listWorkspaceFiles(projectPath: string): Promise<WorkspaceFiles>;
  readWorkspaceFile(projectPath: string, path: string): Promise<WorkspaceFileContent>;
  writeWorkspaceFile(
    projectPath: string,
    path: string,
    text: string,
    expectedSize: number,
    expectedModTime: number,
  ): Promise<WorkspaceFileWrite>;
  pickWorkspaceFile(): Promise<string>;
  readExternalFile(path: string): Promise<WorkspaceFileContent>;
  probeBrowserPage(url: string): Promise<BrowserPageInfo>;
  probeLocalPage(projectPath: string, path: string): Promise<LocalPageInfo>;
};

export type DiffState = {
  loading: boolean;
  error: string;
  diff: GitDiff | null;
};

export type CommitFilesState = {
  loading: boolean;
  error: string;
  files: GitCommitFile[];
};

export type FileContentState = {
  loading: boolean;
  error: string;
  content: WorkspaceFileContent | null;
};

export type PageProbeState = {
  loading: boolean;
  title: string;
  frameable: boolean;
  reason: string;
  /** Loopback address the frame loads, for a workspace file. */
  src?: string;
  /** True when a workspace file left the disk. */
  missing?: boolean;
  /** Modification time of a workspace file, in Unix milliseconds. */
  modTime?: number;
};

export type RightSidebarState = {
  projectPath: string;
  /** Whether the user wants the panel open. The panel is hidden while it does not fit. */
  open: boolean;
  fits: boolean;
  view: RightSidebarView;
  gitMode: GitViewMode;
  width: number;
  /** Whether the panel covers the workspace as an overlay. */
  fullscreen: boolean;
  git: {
    status: GitStatus | null;
    loading: boolean;
    error: string;
    groups: Record<GitChangeGroupId, boolean>;
    expanded: string[];
    diffs: Record<string, DiffState>;
  };
  history: {
    commits: GitCommit[];
    branch: string;
    loading: boolean;
    error: string;
    loaded: boolean;
    expanded: string[];
    files: Record<string, CommitFilesState>;
  };
  files: {
    paths: string[];
    git: boolean;
    truncated: boolean;
    loading: boolean;
    error: string;
    loaded: boolean;
    query: string;
    openFolders: string[];
    tabs: string[];
    activeFile: string | null;
    contents: Record<string, FileContentState>;
    /** Files that show the rendered markdown instead of the source. */
    preview: string[];
    /** Tabs whose editor text differs from the text on disk. */
    dirty: string[];
    /** Tabs the user locked by hand. */
    locked: string[];
    /** True while an Agent of this workspace works, which locks every write. */
    agentLocked: boolean;
  };
  browser: {
    pages: BrowserPage[];
    activePageId: number | null;
    nextPageId: number;
    recent: string[];
    probes: Record<string, PageProbeState>;
    reloadToken: number;
    message: string;
  };
};

function emptyGitState(): RightSidebarState["git"] {
  return {
    status: null,
    loading: false,
    error: "",
    groups: { staged: true, changed: true, untracked: true },
    expanded: [],
    diffs: {},
  };
}

function emptyHistoryState(): RightSidebarState["history"] {
  return { commits: [], branch: "", loading: false, error: "", loaded: false, expanded: [], files: {} };
}

function emptyFilesState(): RightSidebarState["files"] {
  return {
    paths: [],
    git: false,
    truncated: false,
    loading: false,
    error: "",
    loaded: false,
    query: "",
    openFolders: [],
    tabs: [],
    activeFile: null,
    contents: {},
    preview: [],
    dirty: [],
    locked: [],
    agentLocked: false,
  };
}

function emptyBrowserState(): RightSidebarState["browser"] {
  return { pages: [], activePageId: null, nextPageId: 1, recent: [], probes: {}, reloadToken: 0, message: "" };
}

export class RightSidebarStore {
  private state: RightSidebarState;
  private readonly source: RightSidebarDataSource;
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  private gitToken = 0;
  private historyToken = 0;
  private filesToken = 0;
  private availableWidth = Number.POSITIVE_INFINITY;
  private readonly diffTokens = new Map<string, number>();
  private readonly commitTokens = new Map<string, number>();
  private readonly fileTokens = new Map<string, number>();
  private readonly probeTokens = new Map<string, number>();

  constructor(source: RightSidebarDataSource, stored: StoredRightSidebar | null = null) {
    this.source = source;
    this.state = {
      projectPath: "",
      open: stored?.open ?? false,
      fits: true,
      view: stored?.view ?? "changes",
      gitMode: stored?.gitMode ?? "changes",
      width: stored?.width ?? 360,
      fullscreen: false,
      git: emptyGitState(),
      history: emptyHistoryState(),
      files: emptyFilesState(),
      browser: emptyBrowserState(),
    };
  }

  snapshot(): RightSidebarState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Absolute path of a file tab. A tab that already holds an absolute
   * path keeps it. */
  workspaceFilePath(relative: string): string {
    if (isAbsoluteFileKey(relative)) return relative;
    const root = this.state.projectPath;
    return root ? absoluteWorkspacePath(root, relative) : relative;
  }

  setProjectPath(projectPath: string): void {
    if (projectPath === this.state.projectPath) return;
    this.generation += 1;
    this.state = {
      ...this.state,
      projectPath,
      git: emptyGitState(),
      history: emptyHistoryState(),
      files: emptyFilesState(),
    };
    this.notify();
    this.ensureLoaded();
  }

  setAvailableWidth(available: number): void {
    this.availableWidth = available;
    const fits = rightSidebarFits(available);
    if (fits === this.state.fits) return;
    this.state = { ...this.state, fits };
    this.notify();
  }

  toggleView(view: RightSidebarView): void {
    const next = resolveViewToggle(this.state.open, this.state.view, view, this.state.fits);
    if (next.open === this.state.open && next.view === this.state.view) return;
    this.state = {
      ...this.state,
      open: next.open,
      view: next.view,
      fullscreen: next.open ? this.state.fullscreen : false,
    };
    this.persist();
    this.notify();
    if (next.open) {
      void this.refreshGit();
      this.ensureViewLoaded();
    }
  }

  close(): void {
    if (!this.state.open && !this.state.fullscreen) return;
    this.state = { ...this.state, open: false, fullscreen: false };
    this.persist();
    this.notify();
  }

  /** Shows the panel as an overlay over the workspace, or puts it back. */
  setFullscreen(fullscreen: boolean): void {
    if (fullscreen === this.state.fullscreen) return;
    this.state = { ...this.state, fullscreen };
    this.notify();
  }

  toggleFullscreen(): void {
    this.setFullscreen(!this.state.fullscreen);
  }

  setWidth(width: number): void {
    const next = clampRightSidebarWidth(width, Number.POSITIVE_INFINITY);
    if (next === this.state.width) return;
    this.state = { ...this.state, width: next };
    this.persist();
    this.notify();
  }

  /** Width the panel takes now: the chosen width, limited by the room it has. */
  displayedWidth(): number {
    return clampRightSidebarWidth(this.state.width, this.availableWidth);
  }

  setGitMode(mode: GitViewMode): void {
    if (mode === this.state.gitMode) return;
    this.state = { ...this.state, gitMode: mode };
    this.persist();
    this.notify();
    if (mode === "history" && !this.state.history.loaded) void this.refreshHistory();
  }

  /** Reloads what the panel has already loaded. */
  refresh(): void {
    void this.refreshGit();
    if (this.state.history.loaded) void this.refreshHistory();
    if (this.state.files.loaded) void this.refreshFiles();
  }

  async refreshGit(): Promise<void> {
    const projectPath = this.state.projectPath;
    if (!projectPath) return;
    const generation = this.generation;
    this.gitToken += 1;
    const token = this.gitToken;
    this.patchGit({ loading: true, error: "" });
    try {
      const status = await this.source.gitStatus(projectPath);
      if (generation !== this.generation || token !== this.gitToken) return;
      const expanded = this.state.git.expanded;
      this.patchGit({ status, loading: false, error: "", diffs: {} });
      for (const id of expanded) void this.loadDiff(id);
    } catch (cause) {
      if (generation !== this.generation || token !== this.gitToken) return;
      this.patchGit({ loading: false, error: errorText(cause) });
    }
  }

  toggleGroup(group: GitChangeGroupId): void {
    this.patchGit({ groups: { ...this.state.git.groups, [group]: !this.state.git.groups[group] } });
  }

  toggleChange(id: string): void {
    const expanded = this.state.git.expanded;
    if (expanded.includes(id)) {
      this.patchGit({ expanded: expanded.filter((item) => item !== id) });
      return;
    }
    this.patchGit({ expanded: [...expanded, id] });
    const cached = this.state.git.diffs[id];
    if (!cached || cached.error) void this.loadDiff(id);
  }

  async refreshHistory(): Promise<void> {
    const projectPath = this.state.projectPath;
    if (!projectPath) return;
    const generation = this.generation;
    this.historyToken += 1;
    const token = this.historyToken;
    this.patchHistory({ loading: true, error: "" });
    try {
      const history = await this.source.gitHistory(projectPath, gitHistoryLimit);
      if (generation !== this.generation || token !== this.historyToken) return;
      const expanded = this.state.history.expanded;
      this.patchHistory({
        commits: history.commits,
        branch: history.branch ?? "",
        loading: false,
        error: "",
        loaded: true,
        files: {},
      });
      for (const hash of expanded) void this.loadCommitFiles(hash);
    } catch (cause) {
      if (generation !== this.generation || token !== this.historyToken) return;
      this.patchHistory({ loading: false, error: errorText(cause), loaded: true });
    }
  }

  toggleCommit(hash: string): void {
    const expanded = this.state.history.expanded;
    if (expanded.includes(hash)) {
      this.patchHistory({ expanded: expanded.filter((item) => item !== hash) });
      return;
    }
    this.patchHistory({ expanded: [...expanded, hash] });
    const cached = this.state.history.files[hash];
    if (!cached || cached.error) void this.loadCommitFiles(hash);
  }

  async refreshFiles(): Promise<void> {
    const projectPath = this.state.projectPath;
    if (!projectPath) return;
    const generation = this.generation;
    this.filesToken += 1;
    const token = this.filesToken;
    this.patchFiles({ loading: true, error: "" });
    try {
      const files = await this.source.listWorkspaceFiles(projectPath);
      if (generation !== this.generation || token !== this.filesToken) return;
      this.patchFiles({
        paths: files.paths,
        git: files.git,
        truncated: files.truncated,
        loading: false,
        error: "",
        loaded: true,
      });
    } catch (cause) {
      if (generation !== this.generation || token !== this.filesToken) return;
      this.patchFiles({ loading: false, error: errorText(cause), loaded: true });
    }
  }

  setFileQuery(query: string): void {
    if (query === this.state.files.query) return;
    this.patchFiles({ query, activeFile: null });
  }

  toggleFolder(path: string): void {
    const open = this.state.files.openFolders;
    this.patchFiles({ openFolders: open.includes(path) ? open.filter((item) => item !== path) : [...open, path] });
  }

  openFile(path: string): void {
    const tabs = openFileTab(this.state.files.tabs, this.state.files.activeFile, path);
    const openFolders = new Set(this.state.files.openFolders);
    if (!isAbsoluteFileKey(path)) {
      for (const folder of ancestorFolderPaths(path)) openFolders.add(folder);
    }
    this.state = {
      ...this.state,
      view: "files",
      files: {
        ...this.state.files,
        tabs: tabs.tabs,
        activeFile: tabs.active,
        openFolders: [...openFolders],
        query: "",
      },
    };
    this.persist();
    this.notify();
    this.ensureViewLoaded();
    void this.loadFile(path);
  }

  /** Opens a file and makes sure the panel shows it, even when it was closed. */
  revealFile(path: string): void {
    if (!this.state.open) this.toggleView("files");
    this.openFile(path);
  }

  /** Switches a markdown file between the source and the rendered preview. */
  togglePreview(path: string): void {
    const preview = this.state.files.preview;
    this.patchFiles({
      preview: preview.includes(path) ? preview.filter((item) => item !== path) : [...preview, path],
    });
  }

  /** Opens the file the user picked in a system dialog as a new tab. */
  async openPickedFile(): Promise<void> {
    let picked: string;
    try {
      picked = await this.source.pickWorkspaceFile();
    } catch (cause) {
      console.warn("打开文件选择器失败", cause);
      return;
    }
    if (!picked) return;
    this.openFile(workspaceFileKey(this.state.projectPath, picked));
  }

  showTree(): void {
    if (this.state.files.activeFile === null) return;
    this.patchFiles({ activeFile: null });
  }

  showFile(path: string): void {
    if (!this.state.files.tabs.includes(path)) return;
    this.patchFiles({ activeFile: path });
    void this.loadFile(path);
  }

  closeFileTab(path: string): void {
    const next = closeFileTab(this.state.files.tabs, this.state.files.activeFile, path);
    this.patchFiles({
      tabs: next.tabs,
      activeFile: next.active,
      dirty: this.state.files.dirty.filter((item) => item !== path),
      locked: this.state.files.locked.filter((item) => item !== path),
    });
  }

  /** Reloads a tab from disk. A dirty or locked tab keeps its buffer unless
   * the caller forces the reload. */
  reloadFile(path: string, force = false): void {
    const files = this.state.files;
    if (!force && (files.dirty.includes(path) || files.locked.includes(path))) return;
    void this.loadFile(path, true);
  }

  setAgentLocked(locked: boolean): void {
    if (locked === this.state.files.agentLocked) return;
    this.patchFiles({ agentLocked: locked });
  }

  toggleLock(path: string): void {
    const locked = this.state.files.locked;
    this.patchFiles({ locked: locked.includes(path) ? locked.filter((item) => item !== path) : [...locked, path] });
  }

  setDirty(path: string, dirty: boolean): void {
    const current = this.state.files.dirty;
    if (dirty === current.includes(path)) return;
    this.patchFiles({ dirty: dirty ? [...current, path] : current.filter((item) => item !== path) });
  }

  hasDirtyFiles(): boolean {
    return this.state.files.dirty.length > 0;
  }

  /** True when the tab may be edited and saved right now. */
  isFileEditable(path: string): boolean {
    const files = this.state.files;
    const content = files.contents[path]?.content;
    return (
      !isAbsoluteFileKey(path)
      && !files.agentLocked
      && !files.locked.includes(path)
      && !!content
      && !content.binary
      && !content.truncated
    );
  }

  /** Writes the editor text back to disk. A file that changed on disk reports
   * a conflict and stays untouched. */
  async saveFile(path: string, text: string): Promise<WorkspaceFileWrite> {
    const projectPath = this.state.projectPath;
    const current = this.state.files.contents[path]?.content;
    if (!projectPath || isAbsoluteFileKey(path) || !current) {
      throw new Error("这个文件不能保存");
    }
    const result = await this.source.writeWorkspaceFile(
      projectPath,
      path,
      text,
      current.size,
      current.modTime ?? 0,
    );
    if (!result.conflict) this.applyWrite(path, text, result, current);
    return result;
  }

  /** Writes over whatever is on disk now. The user confirmed losing it. */
  async overwriteFile(path: string, text: string): Promise<WorkspaceFileWrite> {
    const projectPath = this.state.projectPath;
    if (!projectPath || isAbsoluteFileKey(path)) {
      throw new Error("这个文件不能保存");
    }
    const disk = await this.source.readWorkspaceFile(projectPath, path);
    const result = await this.source.writeWorkspaceFile(projectPath, path, text, disk.size, disk.modTime ?? 0);
    if (!result.conflict) this.applyWrite(path, text, result, this.state.files.contents[path]?.content ?? disk);
    return result;
  }

  private applyWrite(
    path: string,
    text: string,
    result: WorkspaceFileWrite,
    previous: WorkspaceFileContent,
  ): void {
    this.patchFileContent(path, {
      loading: false,
      error: "",
      content: { ...previous, path: previous.path, text, size: result.size, modTime: result.modTime },
    });
    this.setDirty(path, false);
    void this.refreshGit();
  }

  newPage(): void {
    const id = this.state.browser.nextPageId;
    this.patchBrowser({
      pages: [...this.state.browser.pages, createBrowserPage(id, "")],
      activePageId: id,
      nextPageId: id + 1,
      message: "",
    });
  }

  showHome(): void {
    if (this.state.browser.activePageId === null) return;
    this.patchBrowser({ activePageId: null, message: "" });
  }

  showPage(id: number): void {
    if (!this.state.browser.pages.some((page) => page.id === id)) return;
    this.patchBrowser({ activePageId: id, message: "" });
  }

  closePage(id: number): void {
    const next = closeBrowserPage(this.state.browser.pages, this.state.browser.activePageId, id);
    this.patchBrowser({ pages: next.pages, activePageId: next.activeId, message: "" });
  }

  stepPage(delta: number): void {
    const page = this.activePage();
    if (!page) return;
    const next = stepBrowserPage(page, delta);
    if (next.index === page.index) return;
    this.replacePage(next);
    this.ensureProbe(browserPageUrl(next));
  }

  reloadPage(): void {
    const page = this.activePage();
    const url = browserPageUrl(page);
    this.patchBrowser({ reloadToken: this.state.browser.reloadToken + 1 });
    if (!url) return;
    // A workspace file may have changed on disk, and a failed connection may
    // work on retry, so both probe again.
    const probe = this.state.browser.probes[url];
    if (isLocalPageUrl(url) || (probe && !probe.loading && probe.reason)) this.ensureProbe(url);
  }

  /** Opens a URL in the active page, or in a new page when no page is active. */
  openUrl(url: string): void {
    const page = this.activePage();
    if (page && browserPageUrl(page) === url) {
      this.patchBrowser({ reloadToken: this.state.browser.reloadToken + 1, message: "" });
      return;
    }
    if (page) this.replacePage(navigateBrowserPage(page, url));
    else this.appendPage(createBrowserPage(this.state.browser.nextPageId, url));
    this.patchBrowser({ message: "" });
    this.recordRecent(url);
    this.ensureProbe(url);
  }

  /** Navigates the active page to an address typed by the user. */
  navigate(address: string): boolean {
    const url = normalizeBrowserAddress(address);
    if (!url) {
      this.patchBrowser({ message: "地址无效，只支持 http 和 https 地址" });
      return false;
    }
    this.openUrl(url);
    return true;
  }

  /** Records the final URL of a page after it loaded in the frame. */
  reportPageLoaded(id: number, href: string): void {
    const page = this.state.browser.pages.find((item) => item.id === id);
    if (!page || !href) return;
    let target: string;
    try {
      target = new URL(href).href;
    } catch {
      return;
    }
    if (target === browserPageUrl(page)) return;
    const known = page.entries.lastIndexOf(target);
    this.replacePage(known >= 0 ? { ...page, index: known, title: browserHostTitle(target) } : navigateBrowserPage(page, target));
    this.recordRecent(target);
    this.ensureProbe(target);
  }

  private activePage(): BrowserPage | null {
    const id = this.state.browser.activePageId;
    if (id === null) return null;
    return this.state.browser.pages.find((page) => page.id === id) ?? null;
  }

  private appendPage(page: BrowserPage): void {
    this.patchBrowser({
      pages: [...this.state.browser.pages, page],
      activePageId: page.id,
      nextPageId: Math.max(this.state.browser.nextPageId, page.id + 1),
    });
  }

  private replacePage(page: BrowserPage): void {
    this.patchBrowser({ pages: this.state.browser.pages.map((item) => (item.id === page.id ? page : item)) });
  }

  private recordRecent(url: string): void {
    const recent = [url, ...this.state.browser.recent.filter((item) => item !== url)].slice(0, recentLimit);
    this.patchBrowser({ recent });
  }

  private ensureProbe(url: string): void {
    if (!url) return;
    if (isLocalPageUrl(url)) {
      this.ensureLocalPageProbe(url);
      return;
    }
    const existing = this.state.browser.probes[url];
    if (existing && !existing.loading && !existing.reason) {
      // Stepping back to a known address must not fall back to the host title.
      if (existing.title) this.applyPageTitle(url, existing.title);
      return;
    }
    const token = (this.probeTokens.get(url) ?? 0) + 1;
    this.probeTokens.set(url, token);
    this.patchProbe(url, { loading: true, title: "", frameable: true, reason: "" });
    void (async () => {
      try {
        const info = await this.source.probeBrowserPage(url);
        if (token !== this.probeTokens.get(url)) return;
        this.patchProbe(url, { loading: false, title: info.title, frameable: info.frameable, reason: info.reason ?? "" });
        if (info.title) this.applyPageTitle(url, info.title);
      } catch (cause) {
        if (token !== this.probeTokens.get(url)) return;
        this.patchProbe(url, { loading: false, title: "", frameable: true, reason: errorText(cause) });
      }
    })();
  }

  /** Resolves one workspace file to the loopback page address and reads its
   * title. A file that is gone keeps the address but reports itself missing. */
  private ensureLocalPageProbe(url: string): void {
    const projectPath = this.state.projectPath;
    const clean = workspaceFileKey(projectPath, localPagePath(url));
    if (!projectPath || !clean) {
      this.patchProbe(url, { loading: false, title: "", frameable: false, reason: "只能打开工作区内的文件" });
      return;
    }
    const token = (this.probeTokens.get(url) ?? 0) + 1;
    this.probeTokens.set(url, token);
    this.patchProbe(url, { loading: true, title: "", frameable: false, reason: "" });
    void (async () => {
      try {
        const info = await this.source.probeLocalPage(projectPath, clean);
        if (token !== this.probeTokens.get(url)) return;
        this.patchProbe(url, {
          loading: false,
          title: info.title || splitPath(clean).name,
          frameable: info.exists,
          reason: info.exists ? "" : "文件不存在",
          src: info.url,
          missing: !info.exists,
          modTime: info.modTime,
        });
        this.applyPageTitle(url, info.title || splitPath(clean).name);
      } catch (cause) {
        if (token !== this.probeTokens.get(url)) return;
        this.patchProbe(url, { loading: false, title: "", frameable: false, reason: errorText(cause) });
      }
    })();
  }

  /** Opens one workspace file in the browser panel, through the loopback page
   * service, and shows the panel. */
  openLocalFile(relativePath: string): void {
    const projectPath = this.state.projectPath;
    if (!projectPath) return;
    const clean = relativePath.replaceAll("\\", "/").replace(/^\/+/, "");
    if (!clean) return;
    if (!this.state.open || this.state.view !== "browser") this.toggleView("browser");
    this.openUrl(localPageUrl(absoluteWorkspacePath(projectPath, clean)));
  }

  private applyPageTitle(url: string, title: string): void {
    const pages = this.state.browser.pages.map((page) => (browserPageUrl(page) === url ? { ...page, title } : page));
    this.patchBrowser({ pages });
  }

  private ensureLoaded(): void {
    if (!this.state.projectPath) return;
    void this.refreshGit();
    if (this.state.history.loaded) void this.refreshHistory();
    if (this.state.files.loaded) void this.refreshFiles();
    this.ensureViewLoaded();
  }

  private ensureViewLoaded(): void {
    if (!this.state.projectPath) return;
    if (this.state.view === "files" && !this.state.files.loaded) void this.refreshFiles();
    if (this.state.view === "changes" && this.state.gitMode === "history" && !this.state.history.loaded) {
      void this.refreshHistory();
    }
  }

  private async loadDiff(id: string): Promise<void> {
    const projectPath = this.state.projectPath;
    const separator = id.indexOf(":");
    if (!projectPath || separator < 0) return;
    const staged = id.slice(0, separator) === "staged";
    const path = id.slice(separator + 1);
    const generation = this.generation;
    const token = (this.diffTokens.get(id) ?? 0) + 1;
    this.diffTokens.set(id, token);
    this.patchDiff(id, { loading: true, error: "", diff: null });
    try {
      const diff = await this.source.gitDiff(projectPath, path, staged);
      if (generation !== this.generation || token !== this.diffTokens.get(id)) return;
      this.patchDiff(id, { loading: false, error: "", diff });
    } catch (cause) {
      if (generation !== this.generation || token !== this.diffTokens.get(id)) return;
      this.patchDiff(id, { loading: false, error: errorText(cause), diff: null });
    }
  }

  private async loadCommitFiles(hash: string): Promise<void> {
    const projectPath = this.state.projectPath;
    if (!projectPath) return;
    const generation = this.generation;
    const token = (this.commitTokens.get(hash) ?? 0) + 1;
    this.commitTokens.set(hash, token);
    this.patchCommitFiles(hash, { loading: true, error: "", files: [] });
    try {
      const files = await this.source.gitCommitFiles(projectPath, hash);
      if (generation !== this.generation || token !== this.commitTokens.get(hash)) return;
      this.patchCommitFiles(hash, { loading: false, error: "", files });
    } catch (cause) {
      if (generation !== this.generation || token !== this.commitTokens.get(hash)) return;
      this.patchCommitFiles(hash, { loading: false, error: errorText(cause), files: [] });
    }
  }

  private async loadFile(path: string, force = false): Promise<void> {
    const projectPath = this.state.projectPath;
    const external = isAbsoluteFileKey(path);
    if (!external && !projectPath) return;
    const current = this.state.files.contents[path];
    if (!force && current && (current.loading || current.content)) return;
    const generation = this.generation;
    const token = (this.fileTokens.get(path) ?? 0) + 1;
    this.fileTokens.set(path, token);
    this.patchFileContent(path, { loading: true, error: "", content: null });
    try {
      const content = external
        ? await this.source.readExternalFile(path)
        : await this.source.readWorkspaceFile(projectPath, path);
      if (generation !== this.generation || token !== this.fileTokens.get(path)) return;
      this.patchFileContent(path, { loading: false, error: "", content });
    } catch (cause) {
      if (generation !== this.generation || token !== this.fileTokens.get(path)) return;
      this.patchFileContent(path, { loading: false, error: errorText(cause), content: null });
    }
  }

  private patchGit(patch: Partial<RightSidebarState["git"]>): void {
    this.state = { ...this.state, git: { ...this.state.git, ...patch } };
    this.notify();
  }

  private patchHistory(patch: Partial<RightSidebarState["history"]>): void {
    this.state = { ...this.state, history: { ...this.state.history, ...patch } };
    this.notify();
  }

  private patchFiles(patch: Partial<RightSidebarState["files"]>): void {
    this.state = { ...this.state, files: { ...this.state.files, ...patch } };
    this.notify();
  }

  private patchBrowser(patch: Partial<RightSidebarState["browser"]>): void {
    this.state = { ...this.state, browser: { ...this.state.browser, ...patch } };
    this.notify();
  }

  private patchDiff(id: string, value: DiffState): void {
    this.patchGit({ diffs: { ...this.state.git.diffs, [id]: value } });
  }

  private patchCommitFiles(hash: string, value: CommitFilesState): void {
    this.patchHistory({ files: { ...this.state.history.files, [hash]: value } });
  }

  private patchFileContent(path: string, value: FileContentState): void {
    this.patchFiles({ contents: { ...this.state.files.contents, [path]: value } });
  }

  private patchProbe(url: string, value: PageProbeState): void {
    this.patchBrowser({ probes: { ...this.state.browser.probes, [url]: value } });
  }

  private persist(): void {
    try {
      globalThis.localStorage?.setItem(
        rightSidebarStorageKey,
        serializeStoredRightSidebar({
          open: this.state.open,
          width: this.state.width,
          view: this.state.view,
          gitMode: this.state.gitMode,
        }),
      );
    } catch {}
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

export function readStoredRightSidebar(): StoredRightSidebar | null {
  try {
    return parseStoredRightSidebar(globalThis.localStorage?.getItem(rightSidebarStorageKey) ?? null);
  } catch {
    return null;
  }
}
