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

const collapseStorageKey = "pi-studio.sidebar-collapsed";
const workspaceCollapseStorageKey = "pi-studio.session-list-workspaces-collapsed";
const initialWorkspaceSessionCount = 10;
const workspaceSessionPageSize = 10;

export type SessionListCallbacks = {
  onCreate(): void;
  onCreateInWorkspace(projectPath: string): void;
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

      <div id="session-list" class="session-list"></div>
    </div>
  `;

  const createButton = requiredElement<HTMLButtonElement>(element, "#toggle-create");
  const toggleButton = requiredElement<HTMLButtonElement>(element, "#toggle-sidebar");
  const list = requiredElement<HTMLDivElement>(element, "#session-list");
  const count = requiredElement<HTMLSpanElement>(element, "#session-count");
  const search = requiredElement<HTMLInputElement>(element, "#session-search");

  requiredElement(element, ".session-list-toggle-icon").append(createIcon("panel-left-close"));
  requiredElement(element, ".button-icon").append(createIcon("plus"));
  requiredElement(element, ".search-icon").append(createIcon("search"));

  let currentSessions: Session[] = [];
  let currentSelectedSessionId: string | null = null;
  let currentAttention: ((session: Session) => SessionAttention) | undefined;
  let collapsed = readCollapsed();
  const collapsedWorkspaceKeys = readCollapsedWorkspaces();
  const visibleWorkspaceCounts = new Map<string, number>();

  applyCollapsed();

  createButton.addEventListener("click", callbacks.onCreate);
  toggleButton.addEventListener("click", toggleCollapsed);
  search.addEventListener("input", draw);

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
    list.replaceChildren();
    const query = search.value.trim().toLowerCase();
    const searching = query.length > 0;
    const visibleSessions = searching
      ? currentSessions.filter((info) => sessionMatches(info, query))
      : currentSessions;

    count.textContent = String(currentSessions.length);
    if (visibleSessions.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-sessions";
      empty.textContent = currentSessions.length === 0 ? "还没有会话。创建一个会话开始工作。" : "没有匹配的会话。";
      list.append(empty);
      return;
    }

    for (const group of groupSessionsByWorkspace(visibleSessions)) {
      list.append(drawWorkspaceGroup(group, searching));
    }
  }

  function attentionFor(info: Session): SessionAttention {
    return currentAttention?.(info) ?? "none";
  }

  function drawWorkspaceGroup(group: SessionWorkspaceGroup, searching: boolean): HTMLElement {
    const expanded = searching || !collapsedWorkspaceKeys.has(group.key);
    const section = document.createElement("section");
    section.className = "session-list-workspace-group";
    const attentionLevels = group.sessions.map((info) => attentionFor(info));
    const attentionCount = attentionLevels.filter((level) => level !== "none").length;
    const hasErrorAttention = attentionLevels.includes("error");

    const header = document.createElement("div");
    header.className = "session-list-workspace-header";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "session-list-workspace-toggle";
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    const attentionSuffix = attentionCount > 0 ? `，${attentionCount} 个会话有提醒` : "";
    toggle.setAttribute("aria-label", `${group.name}，${group.sessions.length} 个会话${attentionSuffix}`);
    toggle.title = group.projectPath ? `${group.name}\n${group.projectPath}` : group.name;
    toggle.addEventListener("click", () => toggleWorkspace(group.key));

    const folder = document.createElement("span");
    folder.className = "session-list-workspace-folder";
    folder.append(createIcon("folder"));

    const name = document.createElement("span");
    name.className = "session-list-workspace-name";
    name.textContent = group.name;

    const chevron = document.createElement("span");
    chevron.className = "session-list-workspace-chevron";
    chevron.append(createIcon("chevron-right"));

    toggle.append(folder, name);
    if (attentionCount > 0) {
      const badge = document.createElement("span");
      badge.className = `session-list-workspace-attention${hasErrorAttention ? " attention-error" : ""}`;
      badge.textContent = String(attentionCount);
      toggle.append(badge);
    }
    toggle.append(chevron);

    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "session-list-workspace-add";
    addButton.append(createIcon("plus"));
    addButton.setAttribute("aria-label", `在 ${group.name} 中新建会话`);
    addButton.title = `在 ${group.name} 中新建会话`;
    addButton.addEventListener("click", () => callbacks.onCreateInWorkspace(group.projectPath));

    header.append(toggle, addButton);
    section.append(header);
    if (expanded) section.append(drawWorkspaceSessions(group, searching));
    return section;
  }

  function drawWorkspaceSessions(group: SessionWorkspaceGroup, searching: boolean): HTMLElement {
    const items = document.createElement("div");
    items.className = "session-list-workspace-items";

    const visibleCount = visibleWorkspaceCounts.get(group.key) ?? initialWorkspaceSessionCount;
    const renderedSessions = searching ? group.sessions : group.sessions.slice(0, visibleCount);
    for (const info of renderedSessions) {
      items.append(drawSessionItem(info));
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
      items.append(loadMore);
    }
    return items;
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

    const status = document.createElement("span");
    status.className = `session-status ${info.state}`;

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
    button.append(status, main);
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
