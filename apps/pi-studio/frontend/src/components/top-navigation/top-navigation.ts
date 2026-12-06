import "./top-navigation.css";

import { requiredElement } from "../../lib/dom";
import { createIcon } from "../icon/icon";

export type TopNavigationCallbacks = {
  onToggleSessions(): void;
};

export type TopNavigationView = {
  element: HTMLElement;
  setSessionsExpanded(expanded: boolean): void;
  focusSessions(): void;
};

export function createTopNavigation(callbacks: TopNavigationCallbacks): TopNavigationView {
  const element = document.createElement("nav");
  element.className = "top-navigation";
  element.setAttribute("aria-label", "顶部导航");
  element.innerHTML = `
    <button class="top-navigation-button" type="button" data-top-navigation-action="sessions" aria-label="折叠会话面板" aria-expanded="true" title="折叠会话面板 (Ctrl+B)"></button>
  `;

  const sessionsButton = requiredElement<HTMLButtonElement>(element, "[data-top-navigation-action='sessions']");
  sessionsButton.append(createIcon("panel-left-close"));
  sessionsButton.addEventListener("click", callbacks.onToggleSessions);

  function setSessionsExpanded(expanded: boolean): void {
    const label = expanded ? "折叠会话面板" : "展开会话面板";
    sessionsButton.setAttribute("aria-label", label);
    sessionsButton.setAttribute("aria-expanded", expanded ? "true" : "false");
    sessionsButton.title = `${label} (Ctrl+B)`;
    sessionsButton.replaceChildren(createIcon(expanded ? "panel-left-close" : "panel-left-open"));
  }

  return {
    element,
    setSessionsExpanded,
    focusSessions() {
      sessionsButton.focus();
    },
  };
}
