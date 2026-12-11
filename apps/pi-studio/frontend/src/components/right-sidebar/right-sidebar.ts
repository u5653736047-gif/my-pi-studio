import "./right-sidebar.css";

import type { GitViewMode, RightSidebarView } from "../../models/right-sidebar";
import {
  browserPageUrl,
  clampRightSidebarWidth,
  gitChangeCount,
  RIGHT_SIDEBAR_COLLAPSE_THRESHOLD,
  RIGHT_SIDEBAR_DEFAULT_WIDTH,
  splitPath,
  workspaceFileIcon,
  type BrowserPage,
  type GitChangeGroupId,
} from "../../state/right-sidebar";
import type { RightSidebarState } from "../../state/right-sidebar-store";
import { createIcon, type IconName } from "../icon/icon";
import { createRightSidebarBrowser } from "../right-sidebar-browser/right-sidebar-browser";
import { createRightSidebarFiles } from "../right-sidebar-files/right-sidebar-files";
import { createRightSidebarGit } from "../right-sidebar-git/right-sidebar-git";
import { createIconButton } from "./right-sidebar-parts";

export type RightSidebarCallbacks = {
  onGitMode(mode: GitViewMode): void;
  onToggleGroup(group: GitChangeGroupId): void;
  onToggleChange(id: string): void;
  onToggleCommit(hash: string): void;
  onRefresh(): void;
  onAskPiCommit(): void;
  onAttachFile(path: string): void;
  onOpenFile(path: string): void;
  onFileQuery(query: string): void;
  onToggleFolder(path: string): void;
  onShowTree(): void;
  onShowFile(path: string): void;
  onCloseFileTab(path: string): void;
  onReloadFile(path: string): void;
  onNewPage(): void;
  onShowHome(): void;
  onShowPage(id: number): void;
  onClosePage(id: number): void;
  onStepPage(delta: number): void;
  onReloadPage(): void;
  onNavigate(address: string): void;
  onOpenUrl(url: string): void;
  onPageLoaded(id: number, href: string): void;
  onOpenExternal(url: string): void;
  onWidth(width: number): void;
  onCollapse(): void;
  /** Absolute path of a workspace-relative path, used for tooltips. */
  resolvePath(relative: string): string;
};

export type RightSidebarOptions = {
  /** Width the panel should use, already clamped by the store. */
  width(): number;
  /** Space the panel may take before the conversation area gets too narrow. */
  measureAvailable(): number;
};

export type RightSidebarPanel = {
  element: HTMLElement;
  render(state: RightSidebarState): void;
};

type TabOptions = {
  active: boolean;
  pinned?: boolean;
  icon: IconName;
  label: string;
  title?: string;
  action: string;
  path?: string;
  id?: number;
};

function createTab(options: TabOptions): HTMLElement {
  const tab = document.createElement("div");
  tab.className = `right-sidebar-tab${options.pinned ? " pinned" : ""}${options.active ? " active" : ""}`;

  const main = document.createElement("button");
  main.type = "button";
  main.className = "right-sidebar-tab-main";
  main.setAttribute("role", "tab");
  main.setAttribute("aria-selected", String(options.active));
  main.dataset.tabAction = options.action;
  main.title = options.title ?? options.label;
  if (options.path !== undefined) main.dataset.path = options.path;
  if (options.id !== undefined) main.dataset.id = String(options.id);

  const icon = document.createElement("span");
  icon.className = "right-sidebar-tab-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.append(createIcon(options.icon));
  const name = document.createElement("span");
  name.className = "right-sidebar-tab-name";
  name.textContent = options.label;
  main.append(icon, name);
  tab.append(main);

  if (!options.pinned) {
    const close = document.createElement("button");
    close.type = "button";
    close.className = "right-sidebar-tab-close";
    close.dataset.tabAction = "close";
    if (options.path !== undefined) close.dataset.path = options.path;
    if (options.id !== undefined) close.dataset.id = String(options.id);
    close.setAttribute("aria-label", `关闭 ${options.label}`);
    close.title = "关闭";
    close.append(createIcon("x"));
    tab.append(close);
  }
  return tab;
}

function bindTabStrip(strip: HTMLElement, onAction: (action: string, key: string) => void): void {
  strip.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tab-action]") : null;
    if (!target || !strip.contains(target)) return;
    onAction(target.dataset.tabAction ?? "", target.dataset.path ?? target.dataset.id ?? "");
  });

  strip.addEventListener("keydown", (event) => {
    if (!(event.target instanceof HTMLElement) || !event.target.classList.contains("right-sidebar-tab-main")) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const tabs = Array.from(strip.querySelectorAll<HTMLButtonElement>(".right-sidebar-tab-main"));
    const index = tabs.indexOf(event.target as HTMLButtonElement);
    if (index < 0 || tabs.length === 0) return;
    const next = (index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
    tabs[next]?.click();
    Array.from(strip.querySelectorAll<HTMLButtonElement>(".right-sidebar-tab-main"))[next]?.focus();
  });

  strip.addEventListener(
    "wheel",
    (event) => {
      if (event.deltaX !== 0 || event.deltaY === 0) return;
      strip.scrollLeft += event.deltaY;
      event.preventDefault();
    },
    { passive: false },
  );
}

function revealActiveTab(strip: HTMLElement): void {
  strip.querySelector(".right-sidebar-tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function createRightSidebar(callbacks: RightSidebarCallbacks, options: RightSidebarOptions): RightSidebarPanel {
  const element = document.createElement("aside");
  element.className = "right-sidebar collapsed";
  element.setAttribute("aria-label", "工作区面板");

  const handle = document.createElement("div");
  handle.className = "right-sidebar-resize-handle";
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-label", "调整右侧面板宽度");
  handle.title = "拖动调整宽度，双击恢复默认";

  const content = document.createElement("div");
  content.className = "right-sidebar-content";

  const header = document.createElement("div");
  header.className = "right-sidebar-header";

  const segment = document.createElement("div");
  segment.className = "right-sidebar-segment";
  segment.setAttribute("role", "group");
  segment.setAttribute("aria-label", "git 视图");
  const modeButtons: HTMLButtonElement[] = [];
  for (const [mode, label] of [
    ["changes", "更改"],
    ["history", "历史"],
  ] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "right-sidebar-segment-item";
    button.dataset.gitMode = mode;
    button.setAttribute("aria-pressed", "false");
    button.textContent = label;
    if (mode === "changes") {
      const count = document.createElement("span");
      count.className = "right-sidebar-tab-count";
      count.hidden = true;
      button.append(count);
    }
    button.addEventListener("click", () => callbacks.onGitMode(mode));
    modeButtons.push(button);
    segment.append(button);
  }
  const changeCount = segment.querySelector<HTMLElement>(".right-sidebar-tab-count");

  const fileTabs = document.createElement("div");
  fileTabs.className = "right-sidebar-tabs";
  fileTabs.setAttribute("role", "tablist");
  fileTabs.setAttribute("aria-label", "打开的文件");
  fileTabs.hidden = true;

  const browserTabs = document.createElement("div");
  browserTabs.className = "right-sidebar-tabs";
  browserTabs.setAttribute("role", "tablist");
  browserTabs.setAttribute("aria-label", "打开的页面");
  browserTabs.hidden = true;

  header.append(segment, fileTabs, browserTabs);

  const gitView = createRightSidebarGit({
    onGitMode: callbacks.onGitMode,
    onToggleGroup: callbacks.onToggleGroup,
    onToggleChange: callbacks.onToggleChange,
    onToggleCommit: callbacks.onToggleCommit,
    onRefresh: callbacks.onRefresh,
    onAskPiCommit: callbacks.onAskPiCommit,
    onAttachFile: callbacks.onAttachFile,
    onOpenFile: callbacks.onOpenFile,
  });
  const filesView = createRightSidebarFiles({
    onOpenFile: callbacks.onOpenFile,
    onAttachFile: callbacks.onAttachFile,
    onFileQuery: callbacks.onFileQuery,
    onToggleFolder: callbacks.onToggleFolder,
    onReloadFile: callbacks.onReloadFile,
    resolvePath: callbacks.resolvePath,
  });
  const browserView = createRightSidebarBrowser({
    onNewPage: callbacks.onNewPage,
    onShowHome: callbacks.onShowHome,
    onShowPage: callbacks.onShowPage,
    onClosePage: callbacks.onClosePage,
    onStepPage: callbacks.onStepPage,
    onReloadPage: callbacks.onReloadPage,
    onNavigate: callbacks.onNavigate,
    onOpenUrl: callbacks.onOpenUrl,
    onPageLoaded: callbacks.onPageLoaded,
    onOpenExternal: callbacks.onOpenExternal,
  });

  content.append(header, gitView.element, filesView.element, browserView.element);
  element.append(handle, content);

  bindTabStrip(fileTabs, (action, key) => {
    if (action === "show-tree") callbacks.onShowTree();
    else if (action === "show-file") callbacks.onShowFile(key);
    else if (action === "close") callbacks.onCloseFileTab(key);
  });
  bindTabStrip(browserTabs, (action, key) => {
    const id = Number(key);
    if (action === "show-home") callbacks.onShowHome();
    else if (action === "show-page" && Number.isFinite(id)) callbacks.onShowPage(id);
    else if (action === "close" && Number.isFinite(id)) callbacks.onClosePage(id);
    else if (action === "new-page") callbacks.onNewPage();
  });

  let fileTabsKey = "";
  let browserTabsKey = "";
  let resizing = false;

  function renderFileTabs(state: RightSidebarState): void {
    const files = state.files;
    const key = `${files.tabs.join("\n")}\n${files.activeFile ?? ""}`;
    if (key === fileTabsKey) return;
    fileTabsKey = key;
    const tabs: HTMLElement[] = [
      createTab({ active: files.activeFile === null, pinned: true, icon: "folder", label: "文件", action: "show-tree" }),
    ];
    for (const path of files.tabs) {
      const { name } = splitPath(path);
      tabs.push(
        createTab({
          active: path === files.activeFile,
          icon: workspaceFileIcon(name),
          label: name,
          title: path,
          action: "show-file",
          path,
        }),
      );
    }
    fileTabs.replaceChildren(...tabs);
    revealActiveTab(fileTabs);
  }

  function pageLabel(page: BrowserPage, state: RightSidebarState): string {
    const url = browserPageUrl(page);
    const probe = url ? state.browser.probes[url] : undefined;
    return probe?.title || page.title || "新标签页";
  }

  function renderBrowserTabs(state: RightSidebarState): void {
    const browser = state.browser;
    const labels = browser.pages.map((page) => `${page.id}:${pageLabel(page, state)}`);
    const key = `${labels.join("\n")}\n${browser.activePageId ?? ""}`;
    if (key === browserTabsKey) return;
    browserTabsKey = key;
    const tabs: HTMLElement[] = [
      createTab({ active: browser.activePageId === null, pinned: true, icon: "home", label: "主页", action: "show-home" }),
    ];
    for (const page of browser.pages) {
      const url = browserPageUrl(page);
      const label = pageLabel(page, state);
      tabs.push(
        createTab({
          active: page.id === browser.activePageId,
          icon: "globe",
          label,
          title: url || label,
          action: "show-page",
          id: page.id,
        }),
      );
    }
    const add = createIconButton("plus", "新标签页", callbacks.onNewPage);
    add.classList.add("right-sidebar-tab-new");
    add.dataset.tabAction = "new-page";
    tabs.push(add);
    browserTabs.replaceChildren(...tabs);
    revealActiveTab(browserTabs);
  }

  function render(state: RightSidebarState): void {
    const hidden = !state.open || !state.fits;
    element.classList.toggle("collapsed", hidden);
    element.toggleAttribute("inert", hidden);
    element.setAttribute("aria-hidden", String(hidden));
    if (!resizing) element.style.setProperty("--right-sidebar-width", `${options.width()}px`);

    const view: RightSidebarView = state.view;
    segment.hidden = view !== "changes";
    fileTabs.hidden = view !== "files";
    browserTabs.hidden = view !== "browser";
    gitView.element.hidden = view !== "changes";
    filesView.element.hidden = view !== "files";
    browserView.element.hidden = view !== "browser";

    if (changeCount) {
      changeCount.textContent = String(gitChangeCount(state.git.status));
      changeCount.hidden = state.git.status?.repository !== true;
    }
    for (const button of modeButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.gitMode === state.gitMode));
    }

    renderFileTabs(state);
    renderBrowserTabs(state);
    gitView.render(state);
    filesView.render(state);
    browserView.render(state);
  }

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    resizing = true;
    element.classList.add("resizing");
    document.documentElement.classList.add("is-resizing-right-sidebar");

    const startX = event.clientX;
    const startWidth = element.offsetWidth;
    let raw = startWidth;

    const onMove = (move: PointerEvent): void => {
      raw = startWidth + startX - move.clientX;
      const collapse = raw <= RIGHT_SIDEBAR_COLLAPSE_THRESHOLD;
      element.classList.toggle("collapse-preview", collapse);
      if (!collapse) {
        element.style.setProperty("--right-sidebar-width", `${clampRightSidebarWidth(raw, options.measureAvailable())}px`);
      }
    };
    const onEnd = (): void => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      element.classList.remove("resizing", "collapse-preview");
      document.documentElement.classList.remove("is-resizing-right-sidebar");
      resizing = false;
      if (raw <= RIGHT_SIDEBAR_COLLAPSE_THRESHOLD) {
        callbacks.onCollapse();
        return;
      }
      callbacks.onWidth(clampRightSidebarWidth(raw, options.measureAvailable()));
    };

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  });

  handle.addEventListener("dblclick", () => callbacks.onWidth(RIGHT_SIDEBAR_DEFAULT_WIDTH));

  return { element, render };
}
