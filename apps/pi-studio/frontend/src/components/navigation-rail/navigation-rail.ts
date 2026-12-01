import "./navigation-rail.css";

import { requiredElement } from "../../lib/dom";

export type NavigationRailCallbacks = {
  onToggleSessions(): void;
  onFocusSearch(): void;
  onCreateSession(): void;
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
      <button class="navigation-rail-button" type="button" data-rail-action="create" aria-label="新建会话" title="新建会话 (Ctrl+N)">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </svg>
      </button>
    </div>
  `;

  const sessionsButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='sessions']");
  const searchButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='search']");
  const createButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='create']");

  sessionsButton.addEventListener("click", callbacks.onToggleSessions);
  searchButton.addEventListener("click", callbacks.onFocusSearch);
  createButton.addEventListener("click", callbacks.onCreateSession);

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
