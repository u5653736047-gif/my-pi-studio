import "./navigation-rail.css";

import { requiredElement } from "../../lib/dom";

export type NavigationRailCallbacks = {
  onToggleSessions(): void;
  onFocusSearch(): void;
  onPickWorkspace(): void;
  onCreateSession(): void;
  onOpenSettings(): void;
};

export type NavigationRailView = {
  element: HTMLElement;
  setSessionsExpanded(expanded: boolean): void;
  focusSessions(): void;
};

export function createNavigationRail(callbacks: NavigationRailCallbacks): NavigationRailView {
  const element = document.createElement("nav");
  element.className = "navigation-rail";
  element.setAttribute("aria-label", "主导航");
  element.innerHTML = `
    <div class="navigation-rail-brand" title="Pi Studio" aria-label="Pi Studio">π</div>
    <div class="navigation-rail-actions">
      <button class="navigation-rail-button" type="button" data-rail-action="sessions" aria-label="会话面板" aria-expanded="true" title="会话面板 (Ctrl+B)">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 5.5h14v10H9.5L5 19V5.5Z" />
          <path d="M8.5 9h7" />
          <path d="M8.5 12h4.5" />
        </svg>
      </button>
      <button class="navigation-rail-button" type="button" data-rail-action="search" aria-label="搜索会话" title="搜索会话 (Ctrl+K)">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="6" />
          <path d="m15.5 15.5 4 4" />
        </svg>
      </button>
      <button class="navigation-rail-button" type="button" data-rail-action="workspace" aria-label="选择工作区" title="选择工作区">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4.5 7a1.5 1.5 0 0 1 1.5-1.5h3.7l1.6 2h7.2a1.5 1.5 0 0 1 1.5 1.5v7.5a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 16.5V7Z" />
          <path d="M4.5 10.5H20" />
        </svg>
      </button>
      <button class="navigation-rail-button" type="button" data-rail-action="create" aria-label="新建会话" title="新建会话 (Ctrl+N)">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </svg>
      </button>
    </div>
    <div class="navigation-rail-footer">
      <button class="navigation-rail-button" type="button" data-rail-action="settings" aria-label="设置" title="设置">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="3.2" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
        </svg>
      </button>
    </div>
  `;

  const sessionsButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='sessions']");
  const searchButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='search']");
  const workspaceButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='workspace']");
  const createButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='create']");
  const settingsButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='settings']");

  sessionsButton.addEventListener("click", callbacks.onToggleSessions);
  searchButton.addEventListener("click", callbacks.onFocusSearch);
  workspaceButton.addEventListener("click", callbacks.onPickWorkspace);
  createButton.addEventListener("click", callbacks.onCreateSession);
  settingsButton.addEventListener("click", callbacks.onOpenSettings);

  function setSessionsExpanded(expanded: boolean): void {
    sessionsButton.classList.toggle("active", expanded);
    sessionsButton.setAttribute("aria-expanded", expanded ? "true" : "false");
    sessionsButton.title = `${expanded ? "折叠" : "展开"}会话面板 (Ctrl+B)`;
  }

  return {
    element,
    setSessionsExpanded,
    focusSessions() {
      sessionsButton.focus();
    },
  };
}
