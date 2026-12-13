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
import { createRightSidebarFiles, type FileSelection } from "../right-sidebar-files/right-sidebar-files";
import { createRightSidebarGit } from "../right-sidebar-git/right-sidebar-git";
import {
  createRightSidebarInfo,
  type RightSidebarInfoState,
} from "../right-sidebar-info/right-sidebar-info";
import { createIconButton } from "./right-sidebar-parts";

/** Fallback for the fullscreen slide when no transition event arrives. */
const fullscreenAnimationTimeout = 400;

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
  /** Reloads the workspace tree from disk. */
  onRefreshTree(): void;
  onShowTree(): void;
  onShowFile(path: string): void;
  onCloseFileTab(path: string): void;
  onReloadFile(path: string): void;
  onDiscardFile(path: string): void;
  onTogglePreview(path: string): void;
  onToggleLock(path: string): void;
  onDirtyChange(path: string, dirty: boolean): void;
  onSaveFile(path: string, text: string, overwrite: boolean): Promise<boolean>;
  onQuoteSelection(selection: FileSelection): boolean;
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
  /** Shows the panel as an overlay over the workspace, or puts it back. */
  onFullscreenChange(fullscreen: boolean): void;
  /** Absolute path of a workspace-relative path, used for tooltips. */
  resolvePath(relative: string): string;
  /** Opens a workspace page in the browser panel. */
  onOpenInBrowser(path: string): void;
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
  /** Draws the session information page, which needs session data. */
  renderInfo(state: RightSidebarInfoState): void;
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

  const fullscreenButton = createIconButton("maximize", "全屏", () => toggleFullscreen());
  fullscreenButton.classList.add("right-sidebar-fullscreen");
  fullscreenButton.setAttribute("aria-pressed", "false");

  header.append(segment, fileTabs, browserTabs, fullscreenButton);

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
    onRefreshTree: callbacks.onRefreshTree,
    onReloadFile: callbacks.onReloadFile,
    onDiscardFile: callbacks.onDiscardFile,
    onTogglePreview: callbacks.onTogglePreview,
    onToggleLock: callbacks.onToggleLock,
    onDirtyChange: callbacks.onDirtyChange,
    onSaveFile: callbacks.onSaveFile,
    onQuoteSelection: callbacks.onQuoteSelection,
    onOpenInBrowser: callbacks.onOpenInBrowser,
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

  const infoView = createRightSidebarInfo({ onOpenFile: callbacks.onOpenFile });

  content.append(header, gitView.element, filesView.element, browserView.element, infoView.element);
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
  let fullscreen = false;
  let leavingFullscreen = false;
  let leaveTimer = 0;

  function prefersReducedMotion(): boolean {
    return typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function setFullscreenIcon(active: boolean): void {
    const label = active ? "退出全屏" : "全屏";
    fullscreenButton.replaceChildren(createIcon(active ? "minimize" : "maximize"));
    fullscreenButton.title = label;
    fullscreenButton.setAttribute("aria-label", label);
    fullscreenButton.setAttribute("aria-pressed", String(active));
  }

  function finishFullscreenLeave(): void {
    if (!leavingFullscreen) return;
    leavingFullscreen = false;
    window.clearTimeout(leaveTimer);
    element.classList.remove("fullscreen", "fullscreen-leave");
  }

  function enterFullscreen(): void {
    if (fullscreen) return;
    callbacks.onFullscreenChange(true);
  }

  function exitFullscreen(): void {
    if (!fullscreen) return;
    if (prefersReducedMotion()) {
      callbacks.onFullscreenChange(false);
      return;
    }
    leavingFullscreen = true;
    element.classList.add("fullscreen-leave");
    window.clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(finishFullscreenLeave, fullscreenAnimationTimeout);
    callbacks.onFullscreenChange(false);
  }

  function toggleFullscreen(): void {
    if (fullscreen) exitFullscreen();
    else enterFullscreen();
  }

  /** Keeps the overlay class in step with the store state. */
  function applyFullscreen(active: boolean): void {
    if (active === fullscreen) return;
    fullscreen = active;
    if (active) {
      leavingFullscreen = false;
      window.clearTimeout(leaveTimer);
      element.classList.add("fullscreen");
      element.classList.remove("fullscreen-leave");
      if (!prefersReducedMotion()) {
        element.classList.add("fullscreen-enter");
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            element.classList.remove("fullscreen-enter");
          });
        });
      }
      return;
    }
    if (!leavingFullscreen) element.classList.remove("fullscreen", "fullscreen-leave");
  }

  function renderFileTabs(state: RightSidebarState): void {
    const files = state.files;
    const key = `${files.tabs.join("\n")}\n${files.activeFile ?? ""}\n${files.dirty.join("\n")}`;
    if (key === fileTabsKey) return;
    fileTabsKey = key;
    const tabs: HTMLElement[] = [
      createTab({ active: files.activeFile === null, pinned: true, icon: "folder", label: "文件", action: "show-tree" }),
    ];
    for (const path of files.tabs) {
      const { name } = splitPath(path);
      const tab = createTab({
        active: path === files.activeFile,
        icon: workspaceFileIcon(name),
        label: name,
        title: path,
        action: "show-file",
        path,
      });
      if (files.dirty.includes(path)) {
        const dot = document.createElement("span");
        dot.className = "right-sidebar-tab-dirty";
        dot.title = "有未保存的修改";
        tab.append(dot);
      }
      tabs.push(tab);
    }
    const add = createIconButton("plus", "打开目录树", callbacks.onShowTree);
    add.classList.add("right-sidebar-tab-new");
    tabs.push(add);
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
    // The button carries its own click listener. Adding data-tab-action
    // would make the strip's delegated handler fire a second new page.
    const add = createIconButton("plus", "新标签页", callbacks.onNewPage);
    add.classList.add("right-sidebar-tab-new");
    tabs.push(add);
    browserTabs.replaceChildren(...tabs);
    revealActiveTab(browserTabs);
  }

  function render(state: RightSidebarState): void {
    const hidden = state.fullscreen ? false : !state.open || !state.fits;
    element.classList.toggle("collapsed", hidden);
    element.toggleAttribute("inert", hidden);
    element.setAttribute("aria-hidden", String(hidden));
    if (!resizing) element.style.setProperty("--right-sidebar-width", `${options.width()}px`);
    applyFullscreen(state.fullscreen);
    setFullscreenIcon(state.fullscreen);

    const view: RightSidebarView = state.view;
    segment.hidden = view !== "changes";
    fileTabs.hidden = view !== "files";
    browserTabs.hidden = view !== "browser";
    gitView.element.hidden = view !== "changes";
    filesView.element.hidden = view !== "files";
    browserView.element.hidden = view !== "browser";
    infoView.element.hidden = view !== "info";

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

  element.addEventListener("transitionend", (event) => {
    if (event.target !== element) return;
    if (event.propertyName !== "transform") return;
    finishFullscreenLeave();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!fullscreen) return;
    exitFullscreen();
  });

  return { element, render, renderInfo: (state) => infoView.render(state) };
}
