import "./session-list.css";

import type { Session } from "../../models/session";
import { requiredElement } from "../../lib/dom";
import { createIcon } from "../icon/icon";
import {
  formatRelativeTime,
  groupSessionsByWorkspace,
  sessionMatches,
  sessionWorkspaceKey,
  stateLabel,
} from "../../state/sessions";
import type { SessionWorkspaceGroup } from "../../state/sessions";
import type { SessionAttention } from "../../state/attention";
import {
  clampSidebarWidth,
  defaultSidebarWidth,
  maxSidebarWidth,
  parseStoredSidebarWidth,
  resolveSidebarDrag,
  SIDEBAR_MIN_WIDTH,
  sidebarWidthStorageKey,
} from "../../state/sidebar";

const collapseStorageKey = "pi-studio.sidebar-collapsed";
const workspaceCollapseStorageKey = "pi-studio.session-list-workspaces-collapsed";
const initialWorkspaceSessionCount = 10;
const workspaceSessionPageSize = 10;

export type SessionListCallbacks = {
  onCreate(): void;
  onCreateInWorkspace(projectPath: string): void;
  onPickWorkspace(): void;
  onSelect(sessionId: string): void;
  onCollapseChange?(collapsed: boolean): void;
};

export type SessionListView = {
  element: HTMLElement;
  render(
    sessions: Session[],
    selectedSessionId: string | null,
    attention?: (session: Session) => SessionAttention,
  ): void;
  focusSearch(): void;
  toggleCollapsed(): void;
  isCollapsed(): boolean;
};

type WorkspaceGroupView = {
  section: HTMLElement;
  toggle: HTMLButtonElement;
  name: HTMLSpanElement;
  attention: HTMLSpanElement;
  addButton: HTMLButtonElement;
  drawer: HTMLDivElement;
  itemsInner: HTMLDivElement;
  projectPath: string;
};

export function createSessionList(callbacks: SessionListCallbacks): SessionListView {
  const element = document.createElement("aside");
  element.className = "sidebar";
  element.setAttribute("aria-label", "会话面板");
  element.innerHTML = `
    <div class="sidebar-content">
      <div class="session-list-header">
        <strong class="session-list-title">会话</strong>
        <span id="session-count" class="section-count">0</span>
        <button id="toggle-sidebar" class="session-list-toggle" type="button" aria-label="折叠会话面板">
          <span class="session-list-toggle-icon" aria-hidden="true"></span>
        </button>
      </div>

      <button id="toggle-create" class="button new-session-button" type="button">
        <span class="button-icon" aria-hidden="true"></span>
        <span>新建会话</span>
        <kbd>Ctrl N</kbd>
      </button>

      <div class="sidebar-section">
        <label class="search-box">
          <span class="search-icon" aria-hidden="true"></span>
          <input id="session-search" type="search" placeholder="搜索会话" aria-label="搜索会话" autocomplete="off" />
        </label>
      </div>

      <div class="session-list-workspace-actions">
        <span class="session-list-workspace-actions-label">工作区</span>
        <button class="session-list-workspace-add" type="button" data-session-list-action="pick-workspace" aria-label="添加工作区" title="添加工作区"></button>
      </div>

      <div id="session-list" class="session-list"></div>
    </div>
    <div class="session-list-resize-handle" role="separator" aria-orientation="vertical" aria-label="调整会话面板宽度" title="拖动调整宽度，双击恢复默认"></div>
  `;

  const createButton = requiredElement<HTMLButtonElement>(element, "#toggle-create");
  const toggleButton = requiredElement<HTMLButtonElement>(element, "#toggle-sidebar");
  const pickWorkspaceButton = requiredElement<HTMLButtonElement>(element, "[data-session-list-action='pick-workspace']");
  const list = requiredElement<HTMLDivElement>(element, "#session-list");
  const count = requiredElement<HTMLSpanElement>(element, "#session-count");
  const search = requiredElement<HTMLInputElement>(element, "#session-search");
  const resizeHandle = requiredElement<HTMLDivElement>(element, ".session-list-resize-handle");

  requiredElement(element, ".session-list-toggle-icon").append(createIcon("panel-left-close"));
  requiredElement(element, ".button-icon").append(createIcon("plus"));
  requiredElement(element, ".search-icon").append(createIcon("search"));
  pickWorkspaceButton.append(createIcon("plus"));

  let currentSessions: Session[] = [];
  let currentSelectedSessionId: string | null = null;
  let currentAttention: ((session: Session) => SessionAttention) | undefined;
  let collapsed = readCollapsed();
  let storedWidth = readStoredWidth();
  let resizing = false;
  const collapsedWorkspaceKeys = readCollapsedWorkspaces();
  const visibleWorkspaceCounts = new Map<string, number>();
  const workspaceViews = new Map<string, WorkspaceGroupView>();

  applyWidth();
  applyCollapsed();

  createButton.addEventListener("click", callbacks.onCreate);
  toggleButton.addEventListener("click", toggleCollapsed);
  pickWorkspaceButton.addEventListener("click", callbacks.onPickWorkspace);
  search.addEventListener("input", draw);
  resizeHandle.addEventListener("pointerdown", handleResizePointerDown);
  resizeHandle.addEventListener("dblclick", resetWidth);
  window.addEventListener("resize", () => {
    if (!resizing) applyWidth();
  });

  function toggleCollapsed(): void {
    setCollapsed(!collapsed);
  }

  function setCollapsed(value: boolean): void {
    if (collapsed === value) return;
    collapsed = value;
    applyCollapsed();
    try {
      window.localStorage.setItem(collapseStorageKey, collapsed ? "1" : "0");
    } catch {}
    callbacks.onCollapseChange?.(collapsed);
  }

  function applyCollapsed(): void {
    element.classList.toggle("collapsed", collapsed);
    element.toggleAttribute("inert", collapsed);
    element.setAttribute("aria-hidden", collapsed ? "true" : "false");
    const label = collapsed ? "展开会话面板" : "折叠会话面板";
    toggleButton.setAttribute("aria-label", label);
    toggleButton.title = `${label} (Ctrl+B)`;
  }

  function currentAppliedWidth(): number {
    const viewportWidth = window.innerWidth;
    if (storedWidth === null) return defaultSidebarWidth(viewportWidth);
    return clampSidebarWidth(storedWidth, viewportWidth);
  }

  function applyWidth(overrideWidth?: number): void {
    const viewportWidth = window.innerWidth;
    const width = overrideWidth !== undefined
      ? clampSidebarWidth(overrideWidth, viewportWidth)
      : storedWidth !== null
        ? clampSidebarWidth(storedWidth, viewportWidth)
        : null;
    if (width !== null) {
      element.style.setProperty("--sidebar-width", `${width}px`);
    } else {
      element.style.removeProperty("--sidebar-width");
    }
    const effective = width ?? defaultSidebarWidth(viewportWidth);
    resizeHandle.setAttribute("aria-valuemin", String(SIDEBAR_MIN_WIDTH));
    resizeHandle.setAttribute("aria-valuemax", String(maxSidebarWidth(viewportWidth)));
    resizeHandle.setAttribute("aria-valuenow", String(effective));
  }

  function readStoredWidth(): number | null {
    try {
      return parseStoredSidebarWidth(window.localStorage.getItem(sidebarWidthStorageKey));
    } catch {
      return null;
    }
  }

  function writeStoredWidth(width: number | null): void {
    try {
      if (width === null) {
        window.localStorage.removeItem(sidebarWidthStorageKey);
      } else {
        window.localStorage.setItem(sidebarWidthStorageKey, String(width));
      }
    } catch {}
  }

  function resetWidth(): void {
    storedWidth = null;
    writeStoredWidth(null);
    applyWidth();
  }

  function handleResizePointerDown(event: PointerEvent): void {
    if (event.button !== 0 || collapsed || resizing) return;
    event.preventDefault();
    resizing = true;
    const startLeft = element.getBoundingClientRect().left;
    const widthBeforeDrag = storedWidth;
    let previewCollapsed = false;
    let activeWidth = currentAppliedWidth();
    let moved = false;

    element.classList.add("resizing");
    document.documentElement.classList.add("is-resizing-sidebar");

    const onPointerMove = (moveEvent: PointerEvent) => {
      moved = true;
      const rawWidth = moveEvent.clientX - startLeft;
      const outcome = resolveSidebarDrag(rawWidth, window.innerWidth, previewCollapsed);
      previewCollapsed = outcome.collapsed;
      element.classList.toggle("collapse-preview", previewCollapsed);
      if (!previewCollapsed) {
        activeWidth = outcome.width;
        applyWidth(activeWidth);
      }
    };

    const finishResize = (cancelled = false) => {
      if (!resizing) return;
      resizing = false;
      element.classList.remove("resizing", "collapse-preview");
      document.documentElement.classList.remove("is-resizing-sidebar");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("blur", onPointerCancel);

      if (cancelled || !moved) {
        storedWidth = widthBeforeDrag;
        applyWidth();
        return;
      }
      if (previewCollapsed) {
        storedWidth = widthBeforeDrag;
        applyWidth();
        setCollapsed(true);
        return;
      }
      storedWidth = activeWidth;
      writeStoredWidth(storedWidth);
      applyWidth();
    };

    const onPointerUp = () => finishResize(false);
    const onPointerCancel = () => finishResize(true);

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("blur", onPointerCancel);
  }

  function readCollapsed(): boolean {
    try {
      return window.localStorage.getItem(collapseStorageKey) === "1";
    } catch {
      return false;
    }
  }

  function readCollapsedWorkspaces(): Set<string> {
    try {
      const raw = window.localStorage.getItem(workspaceCollapseStorageKey);
      if (!raw) return new Set();
      const value = JSON.parse(raw) as unknown;
      if (!Array.isArray(value)) return new Set();
      return new Set(value.filter((item): item is string => typeof item === "string"));
    } catch {
      return new Set();
    }
  }

  function writeCollapsedWorkspaces(): void {
    try {
      window.localStorage.setItem(workspaceCollapseStorageKey, JSON.stringify([...collapsedWorkspaceKeys]));
    } catch {}
  }

  function toggleWorkspace(key: string): void {
    if (collapsedWorkspaceKeys.has(key)) {
      collapsedWorkspaceKeys.delete(key);
    } else {
      collapsedWorkspaceKeys.add(key);
    }
    writeCollapsedWorkspaces();
    draw();
  }

  function render(
    sessions: Session[],
    selectedSessionId: string | null,
    attention?: (session: Session) => SessionAttention,
  ): void {
    const selectionChanged = selectedSessionId !== currentSelectedSessionId;
    currentSessions = sessions;
    currentSelectedSessionId = selectedSessionId;
    currentAttention = attention;
    if (selectionChanged && selectedSessionId) {
      const selected = currentSessions.find((info) => info.id === selectedSessionId);
      if (selected && collapsedWorkspaceKeys.delete(sessionWorkspaceKey(selected.projectPath))) {
        writeCollapsedWorkspaces();
      }
    }
    draw();
  }

  function draw(): void {
    const query = search.value.trim().toLowerCase();
    const searching = query.length > 0;
    const visibleSessions = searching
      ? currentSessions.filter((info) => sessionMatches(info, query))
      : currentSessions;

    count.textContent = String(currentSessions.length);
    if (visibleSessions.length === 0) {
      workspaceViews.clear();
      const empty = document.createElement("div");
      empty.className = "empty-sessions";
      empty.textContent = currentSessions.length === 0 ? "还没有会话。创建一个会话开始工作。" : "没有匹配的会话。";
      list.replaceChildren(empty);
      return;
    }

    const sections: HTMLElement[] = [];
    const visibleKeys = new Set<string>();
    for (const group of groupSessionsByWorkspace(visibleSessions)) {
      visibleKeys.add(group.key);
      sections.push(drawWorkspaceGroup(group, searching));
    }
    for (const key of [...workspaceViews.keys()]) {
      if (!visibleKeys.has(key)) workspaceViews.delete(key);
    }
    syncSessionListOrder(sections);
  }

  function syncSessionListOrder(sections: HTMLElement[]): void {
    sections.forEach((section, index) => {
      if (list.children[index] !== section) {
        list.insertBefore(section, list.children[index] ?? null);
      }
    });
    while (list.children.length > sections.length) {
      list.lastElementChild?.remove();
    }
  }

  function attentionFor(info: Session): SessionAttention {
    return currentAttention?.(info) ?? "none";
  }

  function drawWorkspaceGroup(group: SessionWorkspaceGroup, searching: boolean): HTMLElement {
    let view = workspaceViews.get(group.key);
    if (!view) {
      view = createWorkspaceGroupView(group.key);
      workspaceViews.set(group.key, view);
    }
    updateWorkspaceGroup(view, group, searching);
    return view.section;
  }

  function createWorkspaceGroupView(key: string): WorkspaceGroupView {
    const section = document.createElement("section");
    section.className = "session-list-workspace-group";

    const header = document.createElement("div");
    header.className = "session-list-workspace-header";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "session-list-workspace-toggle";

    const folder = document.createElement("span");
    folder.className = "session-list-workspace-folder";
    folder.setAttribute("aria-hidden", "true");

    const closedFolder = document.createElement("span");
    closedFolder.className = "session-list-workspace-folder-icon session-list-workspace-folder-closed";
    closedFolder.append(createIcon("folder"));

    const openFolder = document.createElement("span");
    openFolder.className = "session-list-workspace-folder-icon session-list-workspace-folder-open";
    openFolder.append(createIcon("folder-open"));
    folder.append(closedFolder, openFolder);

    const name = document.createElement("span");
    name.className = "session-list-workspace-name";

    const attention = document.createElement("span");
    attention.hidden = true;

    const chevron = document.createElement("span");
    chevron.className = "session-list-workspace-chevron";
    chevron.append(createIcon("chevron-right"));

    toggle.append(folder, name, attention, chevron);

    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "session-list-workspace-add";
    addButton.append(createIcon("plus"));

    const drawer = document.createElement("div");
    drawer.className = "session-list-workspace-drawer";

    const items = document.createElement("div");
    items.className = "session-list-workspace-items";

    const itemsInner = document.createElement("div");
    itemsInner.className = "session-list-workspace-items-inner";

    items.append(itemsInner);
    drawer.append(items);
    header.append(toggle, addButton);
    section.append(header, drawer);

    const view: WorkspaceGroupView = {
      section,
      toggle,
      name,
      attention,
      addButton,
      drawer,
      itemsInner,
      projectPath: "",
    };
    toggle.addEventListener("click", () => toggleWorkspace(key));
    addButton.addEventListener("click", () => callbacks.onCreateInWorkspace(view.projectPath));
    return view;
  }

  function updateWorkspaceGroup(view: WorkspaceGroupView, group: SessionWorkspaceGroup, searching: boolean): void {
    const expanded = searching || !collapsedWorkspaceKeys.has(group.key);
    const attentionLevels = group.sessions.map((info) => attentionFor(info));
    const attentionCount = attentionLevels.filter((level) => level !== "none").length;
    const hasErrorAttention = attentionLevels.includes("error");
    const attentionSuffix = attentionCount > 0 ? `，${attentionCount} 个会话有提醒` : "";

    view.projectPath = group.projectPath;
    view.toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    view.toggle.setAttribute("aria-label", `${group.name}，${group.sessions.length} 个会话${attentionSuffix}`);
    view.toggle.title = group.projectPath ? `${group.name}\n${group.projectPath}` : group.name;

    view.name.textContent = group.name;

    view.attention.hidden = attentionCount === 0;
    view.attention.className = `session-list-workspace-attention${hasErrorAttention ? " attention-error" : ""}`;
    view.attention.textContent = String(attentionCount);

    view.addButton.setAttribute("aria-label", `在 ${group.name} 中新建会话`);
    view.addButton.title = `在 ${group.name} 中新建会话`;

    view.drawer.classList.toggle("session-list-workspace-drawer-expanded", expanded);
    view.drawer.setAttribute("aria-hidden", expanded ? "false" : "true");
    view.drawer.toggleAttribute("inert", !expanded);
    updateWorkspaceSessions(view, group, searching);
  }

  function updateWorkspaceSessions(view: WorkspaceGroupView, group: SessionWorkspaceGroup, searching: boolean): void {
    const renderedItems: HTMLElement[] = [];
    const visibleCount = visibleWorkspaceCounts.get(group.key) ?? initialWorkspaceSessionCount;
    const renderedSessions = searching ? group.sessions : group.sessions.slice(0, visibleCount);
    for (const info of renderedSessions) {
      renderedItems.push(drawSessionItem(info));
    }

    if (!searching && group.sessions.length > renderedSessions.length) {
      const loadMore = document.createElement("button");
      loadMore.type = "button";
      loadMore.className = "session-list-load-more";
      loadMore.textContent = `显示更多（还有 ${group.sessions.length - renderedSessions.length} 个）`;
      loadMore.addEventListener("click", () => {
        visibleWorkspaceCounts.set(group.key, visibleCount + workspaceSessionPageSize);
        draw();
      });
      renderedItems.push(loadMore);
    }
    view.itemsInner.replaceChildren(...renderedItems);
  }

  function drawSessionItem(info: Session): HTMLButtonElement {
    const title = info.name || "未命名会话";
    const attention = attentionFor(info);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `session-item${info.id === currentSelectedSessionId ? " active" : ""}`;
    if (attention !== "none") button.classList.add(`attention-${attention}`);
    let attentionText = "";
    if (attention === "unread") attentionText = "，有新内容";
    if (attention === "error") attentionText = "，有新错误";
    button.setAttribute("aria-label", `${title}，${stateLabel(info.state)}${attentionText}`);
    button.title = `${title}\n${info.projectPath}`;
    button.addEventListener("click", () => callbacks.onSelect(info.id));

    const main = document.createElement("div");
    main.className = "session-main";

    const titleElement = document.createElement("span");
    titleElement.className = "session-title";
    titleElement.textContent = title;

    const timeElement = document.createElement("time");
    timeElement.className = "session-list-item-time";
    const rawTime = info.updatedAt || info.createdAt;
    if (rawTime) timeElement.dateTime = rawTime;
    timeElement.textContent = formatRelativeTime(rawTime) || stateLabel(info.state);

    main.append(titleElement, timeElement);
    if (info.state !== "running") {
      const status = document.createElement("span");
      status.className = `session-status ${info.state}`;
      button.append(status);
    }
    button.append(main);
    if (attention !== "none") {
      const marker = document.createElement("span");
      marker.className = `session-item-attention attention-${attention}`;
      marker.setAttribute("aria-hidden", "true");
      button.append(marker);
    }
    return button;
  }

  return {
    element,
    render,
    toggleCollapsed,
    isCollapsed() {
      return collapsed;
    },
    focusSearch() {
      setCollapsed(false);
      search.focus();
      search.select();
    },
  };
}
