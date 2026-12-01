import "./session-list.css";

import type { Session } from "../../models/session";
import { requiredElement } from "../../lib/dom";
import { sessionMatches } from "../../state/sessions";

const collapseStorageKey = "pi-studio.sidebar-collapsed";

export type SessionListCallbacks = {
  onCreate(): void;
  onSelect(sessionId: string): void;
};

export type SessionListView = {
  element: HTMLElement;
  render(sessions: Session[], selectedSessionId: string | null): void;
  focusSearch(): void;
  toggleCollapsed(): void;
};

export function createSessionList(callbacks: SessionListCallbacks): SessionListView {
  const element = document.createElement("aside");
  element.className = "sidebar";
  element.innerHTML = `
    <div class="brand">
      <div class="brand-mark">π</div>
      <div class="brand-text">
        <strong>Pi Studio</strong>
      </div>
      <button id="toggle-sidebar" class="session-list-toggle" type="button" aria-label="折叠侧栏">
        <span class="session-list-toggle-icon" aria-hidden="true">❮</span>
      </button>
    </div>

    <button id="toggle-create" class="button primary new-session-button" type="button">
      <span class="button-icon">+</span>
      <span>新建会话</span>
    </button>

    <div class="sidebar-section">
      <div class="section-heading">
        <span>会话</span>
        <span id="session-count" class="section-count">0</span>
      </div>
      <label class="search-box">
        <span class="search-icon">⌕</span>
        <input id="session-search" type="search" placeholder="搜索会话" aria-label="搜索会话" autocomplete="off" />
      </label>
    </div>

    <div id="session-list" class="session-list"></div>
  `;

  const createButton = requiredElement<HTMLButtonElement>(element, "#toggle-create");
  const toggleButton = requiredElement<HTMLButtonElement>(element, "#toggle-sidebar");
  const list = requiredElement<HTMLDivElement>(element, "#session-list");
  const count = requiredElement<HTMLSpanElement>(element, "#session-count");
  const search = requiredElement<HTMLInputElement>(element, "#session-search");

  let currentSessions: Session[] = [];
  let currentSelectedSessionId: string | null = null;
  let collapsed = readCollapsed();

  applyCollapsed();

  createButton.addEventListener("click", callbacks.onCreate);
  toggleButton.addEventListener("click", toggleCollapsed);
  search.addEventListener("input", draw);

  function toggleCollapsed(): void {
    setCollapsed(!collapsed);
  }

  function setCollapsed(value: boolean): void {
    collapsed = value;
    applyCollapsed();
    try {
      window.localStorage.setItem(collapseStorageKey, collapsed ? "1" : "0");
    } catch {}
  }

  function applyCollapsed(): void {
    element.classList.toggle("collapsed", collapsed);
    const label = collapsed ? "展开侧栏" : "折叠侧栏";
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

  function render(sessions: Session[], selectedSessionId: string | null): void {
    currentSessions = sessions;
    currentSelectedSessionId = selectedSessionId;
    draw();
  }

  function draw(): void {
    list.replaceChildren();
    const query = search.value.trim().toLowerCase();
    const visibleSessions = query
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

    for (const info of visibleSessions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `session-item${info.id === currentSelectedSessionId ? " active" : ""}`;
      button.addEventListener("click", () => callbacks.onSelect(info.id));

      const status = document.createElement("span");
      status.className = `session-status ${info.state}`;

      const main = document.createElement("div");
      main.className = "session-main";

      const title = document.createElement("span");
      title.className = "session-title";
      title.textContent = info.name || "未命名会话";
      main.append(title);
      button.title = `${info.name || "未命名会话"}\n${info.projectPath}`;
      button.append(status, main);
      list.append(button);
    }
  }

  return {
    element,
    render,
    toggleCollapsed,
    focusSearch() {
      setCollapsed(false);
      search.focus();
      search.select();
    },
  };
}
