import "./session-list.css";

import type { Session } from "../../models/session";
import { requiredElement } from "../../lib/dom";
import { createIcon, type IconName } from "../icon/icon";
import {
  groupSessionsByWorkspace,
  sessionMatches,
  sessionWorkspaceKey,
  stateLabel,
} from "../../state/sessions";
import type { SessionWorkspaceGroup } from "../../state/sessions";
import type { SessionAttention } from "../../state/attention";
import {
  createSessionRowPopover,
  type SessionProjectInfo,
  type SessionRowPopoverData,
} from "../session-row-popover/session-row-popover";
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
  onRename(sessionId: string, name: string): void;
  onFork(sessionId: string): void;
  onDelete(sessionId: string): void;
  onCollapseChange?(collapsed: boolean): void;
  /** 浮层里显示的 Git 概要，没有缓存时返回 undefined。 */
  resolveProjectInfo?(projectPath: string): SessionProjectInfo | undefined;
  /** 浮层打开时请求一次工作区 Git 概要。 */
  requestProjectInfo?(projectPath: string): void;
};

/** 渲染一帧列表需要的额外数据。 */
export type SessionListContext = {
  /** 运行中的会话返回本次运行已用毫秒数。 */
  runElapsed?(sessionId: string): number | undefined;
};

/** 会话行只留一个 5px 圆点：运行中、未读、错误。空闲行什么都不画。 */
function rowDotKind(info: Session, attention: SessionAttention): "running" | "unread" | "error" | "" {
  if (info.state === "error" || attention === "error") return "error";
  if (info.state === "busy") return "running";
  if (attention === "unread") return "unread";
  return "";
}

export type SessionListView = {
  element: HTMLElement;
  render(
    sessions: Session[],
    selectedSessionId: string | null,
    attention?: (session: Session) => SessionAttention,
    context?: SessionListContext,
  ): void;
  /** 工作区 Git 概要到达后重画打开中的浮层。 */
  refreshPopover(): void;
  focusSearch(): void;
  toggleCollapsed(): void;
  isCollapsed(): boolean;
};

type WorkspaceGroupView = {
  section: HTMLElement;
  toggle: HTMLButtonElement;
  name: HTMLSpanElement;
  count: HTMLSpanElement;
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
  const pickWorkspaceButton = requiredElement<HTMLButtonElement>(element, "[data-session-list-action='pick-workspace']");
  const list = requiredElement<HTMLDivElement>(element, "#session-list");
  const count = requiredElement<HTMLSpanElement>(element, "#session-count");
  const search = requiredElement<HTMLInputElement>(element, "#session-search");
  const resizeHandle = requiredElement<HTMLDivElement>(element, ".session-list-resize-handle");

  requiredElement(element, ".button-icon").append(createIcon("plus"));
  requiredElement(element, ".search-icon").append(createIcon("search"));
  pickWorkspaceButton.append(createIcon("plus"));

  type SessionMenuState = {
    sessionId: string;
    mode: "actions" | "rename";
    x: number;
    y: number;
  };

  const menu = document.createElement("div");
  menu.className = "session-list-menu";
  menu.setAttribute("data-dropdown-menu", "");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-hidden", "true");
  menu.toggleAttribute("inert", true);
  menu.innerHTML = `
    <div class="session-list-menu-clip" data-dropdown-clip>
      <div class="session-list-menu-inner" data-dropdown-inner>
        <div class="session-list-menu-panel" data-session-menu-panel></div>
      </div>
    </div>
  `;
  document.body.append(menu);
  const menuPanel = requiredElement<HTMLDivElement>(menu, "[data-session-menu-panel]");
  let menuState: SessionMenuState | null = null;

  let currentSessions: Session[] = [];
  let currentSelectedSessionId: string | null = null;
  let currentAttention: ((session: Session) => SessionAttention) | undefined;
  let currentContext: SessionListContext | undefined;
  let collapsed = readCollapsed();
  let storedWidth = readStoredWidth();
  let resizing = false;
  const collapsedWorkspaceKeys = readCollapsedWorkspaces();
  const visibleWorkspaceCounts = new Map<string, number>();
  const workspaceViews = new Map<string, WorkspaceGroupView>();

  applyWidth();
  applyCollapsed();

  createButton.addEventListener("click", callbacks.onCreate);
  pickWorkspaceButton.addEventListener("click", callbacks.onPickWorkspace);
  search.addEventListener("input", draw);
  resizeHandle.addEventListener("pointerdown", handleResizePointerDown);
  resizeHandle.addEventListener("dblclick", resetWidth);
  list.addEventListener("scroll", () => {
    closeMenu();
    hidePopover();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!menuState) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (menu.contains(target)) return;
    if (target instanceof Element && target.closest(".session-list-item-menu-trigger")) return;
    closeMenu();
  });
  document.addEventListener("keydown", handleMenuKeydown);
  window.addEventListener("resize", () => {
    closeMenu();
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

  function openMenu(sessionId: string, x: number, y: number, mode: "actions" | "rename" = "actions"): void {
    menuState = { sessionId, mode, x, y };
    syncMenuRows();
    drawMenu();
    menu.setAttribute("data-dropdown-open", "true");
    menu.setAttribute("aria-hidden", "false");
    menu.toggleAttribute("inert", false);
    const width = 208;
    const height = mode === "rename" ? 150 : 170;
    const left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - height - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    queueMicrotask(() => {
      if (!menuState) return;
      if (mode === "rename") {
        const input = menu.querySelector<HTMLInputElement>("[data-session-rename-input]");
        input?.focus();
        input?.select();
        return;
      }
      menu.querySelector<HTMLButtonElement>("[data-menu-item]:not(:disabled)")?.focus();
    });
  }

  function closeMenu(restoreFocus = false): void {
    if (!menuState) return;
    const sessionId = menuState.sessionId;
    menuState = null;
    syncMenuRows();
    menu.removeAttribute("data-dropdown-open");
    menu.setAttribute("aria-hidden", "true");
    menu.toggleAttribute("inert", true);
    if (restoreFocus) {
      menuTriggerFor(sessionId)?.focus();
    }
  }

  function syncMenuRows(): void {
    for (const row of element.querySelectorAll<HTMLElement>("[data-session-menu-row]")) {
      const open = menuState?.sessionId === row.dataset.sessionMenuRow;
      row.classList.toggle("menu-open", open);
      row.querySelector<HTMLButtonElement>(".session-list-item-menu-trigger")?.setAttribute("aria-expanded", open ? "true" : "false");
    }
  }

  function menuTriggerFor(sessionId: string): HTMLButtonElement | null {
    const row = element.querySelector(`[data-session-menu-row="${CSS.escape(sessionId)}"]`);
    return row?.querySelector<HTMLButtonElement>(".session-list-item-menu-trigger") ?? null;
  }

  function drawMenu(): void {
    if (!menuState) return;
    const info = currentSessions.find((session) => session.id === menuState?.sessionId);
    if (!info) {
      closeMenu();
      return;
    }
    menuPanel.replaceChildren();
    if (menuState.mode === "rename") {
      menu.setAttribute("role", "dialog");
      menu.setAttribute("aria-label", "重命名会话");
      drawRenameMenu(info);
      return;
    }
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "会话操作");
    drawActionMenu(info);
  }

  function menuItem(
    iconName: IconName,
    label: string,
    action: () => void,
    options: { danger?: boolean; disabled?: boolean; title?: string } = {},
  ): HTMLButtonElement {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `session-list-menu-item${options.danger ? " danger" : ""}`;
    item.setAttribute("role", "menuitem");
    item.dataset.menuItem = "true";
    item.disabled = options.disabled === true;
    if (options.title) item.title = options.title;
    const icon = document.createElement("span");
    icon.className = "session-list-menu-item-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.append(createIcon(iconName));
    const text = document.createElement("span");
    text.textContent = label;
    item.append(icon, text);
    item.addEventListener("click", action);
    return item;
  }

  function drawActionMenu(info: Session): void {
    if (!menuState) return;
    const sessionId = info.id;
    const busy = info.state === "starting" || info.state === "busy" || info.state === "stopping";
    menuPanel.append(
      menuItem("pencil", "重命名", () => {
        if (!menuState) return;
        menuState = { ...menuState, mode: "rename" };
        drawMenu();
        queueMicrotask(() => {
          const input = menu.querySelector<HTMLInputElement>("[data-session-rename-input]");
          input?.focus();
          input?.select();
        });
      }),
      menuItem("git-fork", "分叉", () => {
        closeMenu();
        callbacks.onFork(sessionId);
      }, {
        disabled: !info.hasUserMessages || busy,
        title: busy ? "请等待会话完成" : info.hasUserMessages ? "分叉会话" : "会话还没有可分叉的内容",
      }),
      menuItem("trash", "删除", () => {
        closeMenu();
        callbacks.onDelete(sessionId);
      }, {
        danger: true,
        disabled: busy,
        title: busy ? "请先停止会话" : "删除会话",
      }),
    );
  }

  function drawRenameMenu(info: Session): void {
    if (!menuState) return;
    const sessionId = info.id;
    const editor = document.createElement("div");
    editor.className = "session-list-rename-editor";

    const input = document.createElement("input");
    input.className = "session-list-rename-input";
    input.dataset.sessionRenameInput = "true";
    input.type = "text";
    input.value = info.name || "未命名会话";
    input.setAttribute("aria-label", "会话名称");
    input.autocomplete = "off";

    const error = document.createElement("div");
    error.className = "session-list-rename-error";
    error.textContent = "名称不能为空";
    error.hidden = true;

    const actions = document.createElement("div");
    actions.className = "session-list-rename-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "button subtle session-list-rename-cancel";
    cancel.textContent = "取消";
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "button primary session-list-rename-confirm";
    confirm.textContent = "确认";
    actions.append(cancel, confirm);

    const submit = () => {
      const value = input.value.trim();
      if (!value) {
        error.hidden = false;
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }
      closeMenu();
      callbacks.onRename(sessionId, value);
    };
    confirm.addEventListener("click", submit);
    cancel.addEventListener("click", () => closeMenu(true));
    input.addEventListener("input", () => {
      error.hidden = true;
      input.removeAttribute("aria-invalid");
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submit();
      }
    });

    editor.append(input, error, actions);
    menuPanel.append(editor);
  }

  function handleMenuKeydown(event: KeyboardEvent): void {
    if (!menuState) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (menuState.mode !== "actions") return;
    if (!menu.contains(document.activeElement)) return;
    const items = [...menu.querySelectorAll<HTMLButtonElement>("[data-menu-item]")].filter((item) => !item.disabled);
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = current;
    if (event.key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % items.length;
    else if (event.key === "ArrowUp") next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else return;
    event.preventDefault();
    items[next]?.focus();
  }

  function render(
    sessions: Session[],
    selectedSessionId: string | null,
    attention?: (session: Session) => SessionAttention,
    context?: SessionListContext,
  ): void {
    const selectionChanged = selectedSessionId !== currentSelectedSessionId;
    currentSessions = sessions;
    currentSelectedSessionId = selectedSessionId;
    currentAttention = attention;
    currentContext = context;
    if (selectionChanged && selectedSessionId) {
      const selected = currentSessions.find((info) => info.id === selectedSessionId);
      if (selected && collapsedWorkspaceKeys.delete(sessionWorkspaceKey(selected.projectPath))) {
        writeCollapsedWorkspaces();
      }
    }
    draw();
  }

  /* ---------- 会话行悬浮浮层 ---------- */
  const popover = createSessionRowPopover();
  document.body.append(popover.element);
  let popoverSessionId: string | null = null;
  let popoverAnchor: HTMLElement | null = null;
  let showTimer: number | undefined;
  let hideTimer: number | undefined;
  let popoverPointerInside = false;

  popover.element.addEventListener("pointerenter", () => {
    popoverPointerInside = true;
    window.clearTimeout(hideTimer);
    hideTimer = undefined;
  });
  popover.element.addEventListener("pointerleave", () => {
    popoverPointerInside = false;
    scheduleHidePopover();
  });
  window.addEventListener("resize", hidePopover);

  function popoverData(info: Session): SessionRowPopoverData {
    return {
      session: info,
      projectInfo: callbacks.resolveProjectInfo?.(info.projectPath),
      elapsedMs: currentContext?.runElapsed?.(info.id),
      unread: attentionFor(info) === "unread",
    };
  }

  function positionPopover(anchor: HTMLElement): void {
    const rect = anchor.getBoundingClientRect();
    const width = popover.element.offsetWidth;
    const height = popover.element.offsetHeight;
    const left = Math.max(8, Math.min(rect.right + 8, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(rect.top + rect.height / 2 - height / 2, window.innerHeight - height - 8));
    popover.element.style.left = `${left}px`;
    popover.element.style.top = `${top}px`;
  }

  function showPopover(sessionId: string, anchor: HTMLElement): void {
    window.clearTimeout(showTimer);
    window.clearTimeout(hideTimer);
    showTimer = undefined;
    hideTimer = undefined;
    const info = currentSessions.find((item) => item.id === sessionId);
    if (!info || collapsed) {
      hidePopover();
      return;
    }
    popoverSessionId = sessionId;
    popoverAnchor = anchor;
    popover.render(popoverData(info));
    popover.element.hidden = false;
    positionPopover(anchor);
    callbacks.requestProjectInfo?.(info.projectPath);
  }

  function schedulePopover(sessionId: string, anchor: HTMLElement): void {
    window.clearTimeout(hideTimer);
    hideTimer = undefined;
    if (popoverSessionId === sessionId) return;
    window.clearTimeout(showTimer);
    showTimer = window.setTimeout(() => showPopover(sessionId, anchor), 240);
  }

  function scheduleHidePopover(): void {
    window.clearTimeout(showTimer);
    window.clearTimeout(hideTimer);
    showTimer = undefined;
    hideTimer = window.setTimeout(hidePopover, 120);
  }

  function hidePopover(): void {
    window.clearTimeout(showTimer);
    window.clearTimeout(hideTimer);
    showTimer = undefined;
    hideTimer = undefined;
    popoverSessionId = null;
    popoverAnchor = null;
    popoverPointerInside = false;
    popover.element.hidden = true;
  }

  function refreshPopover(): void {
    const info = currentSessions.find((item) => item.id === popoverSessionId);
    if (!info || !popoverAnchor || !popoverAnchor.isConnected) {
      hidePopover();
      return;
    }
    popover.render(popoverData(info));
    positionPopover(popoverAnchor);
  }

  function draw(): void {
    const query = search.value.trim().toLowerCase();
    const searching = query.length > 0;
    const visibleSessions = searching
      ? currentSessions.filter((info) => sessionMatches(info, query))
      : currentSessions;
    if (menuState && !currentSessions.some((info) => info.id === menuState?.sessionId)) {
      closeMenu();
    }

    count.textContent = String(currentSessions.length);
    if (visibleSessions.length === 0) {
      workspaceViews.clear();
      const empty = document.createElement("div");
      empty.className = "empty-sessions";
      empty.textContent = currentSessions.length === 0 ? "还没有会话。创建一个会话开始工作。" : "没有匹配的会话。";
      list.replaceChildren(empty);
      hidePopover();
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
    refreshPopover();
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

    const count = document.createElement("span");
    count.className = "session-list-workspace-count";

    const chevron = document.createElement("span");
    chevron.className = "session-list-workspace-chevron";
    chevron.append(createIcon("chevron-right"));

    toggle.append(folder, name, count, chevron);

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
      count,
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

    view.count.textContent = String(group.sessions.length);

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

  function drawSessionItem(info: Session): HTMLElement {
    const title = info.name || "未命名会话";
    const attention = attentionFor(info);
    const row = document.createElement("div");
    row.className = `session-list-row${menuState?.sessionId === info.id ? " menu-open" : ""}`;
    row.dataset.sessionMenuRow = info.id;

    const button = document.createElement("button");
    button.type = "button";
    button.className = `session-item${info.id === currentSelectedSessionId ? " active" : ""}`;
    let attentionText = "";
    if (attention === "unread") attentionText = "，有新内容";
    if (attention === "error") attentionText = "，有新错误";
    button.setAttribute("aria-label", `${title}，${stateLabel(info.state)}${attentionText}`);
    button.addEventListener("click", () => callbacks.onSelect(info.id));

    // 圆点始终占位，空闲行保持透明，标题才能对齐。
    const dot = document.createElement("span");
    dot.className = `session-dot ${rowDotKind(info, attention)}`.trim();
    dot.setAttribute("aria-hidden", "true");
    button.append(dot);

    const titleElement = document.createElement("span");
    titleElement.className = "session-title";
    titleElement.textContent = title;
    button.append(titleElement);

    row.addEventListener("pointerenter", () => {
      popoverPointerInside = true;
      schedulePopover(info.id, row);
    });
    row.addEventListener("pointerleave", () => {
      popoverPointerInside = false;
      scheduleHidePopover();
    });
    // 只有键盘聚焦才出浮层，鼠标点击不会把它固定住。
    row.addEventListener("focusin", (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.matches(":focus-visible")) {
        showPopover(info.id, row);
      }
    });
    row.addEventListener("focusout", () => {
      if (!popoverPointerInside) scheduleHidePopover();
    });

    const menuTrigger = document.createElement("button");
    menuTrigger.type = "button";
    menuTrigger.className = "session-list-item-menu-trigger";
    menuTrigger.setAttribute("aria-label", `${title} 的会话操作`);
    menuTrigger.setAttribute("aria-haspopup", "menu");
    menuTrigger.setAttribute("aria-expanded", menuState?.sessionId === info.id ? "true" : "false");
    menuTrigger.title = "会话操作";
    menuTrigger.append(createIcon("more-horizontal"));
    menuTrigger.addEventListener("click", (event) => {
      event.stopPropagation();
      if (menuState?.sessionId === info.id) {
        closeMenu(true);
        return;
      }
      const rect = menuTrigger.getBoundingClientRect();
      openMenu(info.id, rect.right - 196, rect.bottom + 4);
    });
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openMenu(info.id, event.clientX, event.clientY);
    });

    row.append(button, menuTrigger);
    return row;
  }

  return {
    element,
    render,
    refreshPopover,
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
