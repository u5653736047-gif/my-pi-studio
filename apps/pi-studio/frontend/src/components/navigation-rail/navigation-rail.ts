import "./navigation-rail.css";

import { requiredElement } from "../../lib/dom";
import { createIcon } from "../icon/icon";
import { createPiLogo } from "../pi-logo/pi-logo";

export type NavigationRailCallbacks = {
  onToggleSessions(): void;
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
    <div class="navigation-rail-brand" title="Pi Studio" role="img" aria-label="Pi Studio"></div>
    <div class="navigation-rail-actions">
      <button class="navigation-rail-button" type="button" data-rail-action="sessions" aria-label="会话面板" aria-expanded="true" title="会话面板 (Ctrl+B)"></button>
    </div>
    <div class="navigation-rail-footer">
      <button class="navigation-rail-button" type="button" data-rail-action="settings" aria-label="设置" title="设置"></button>
    </div>
  `;

  const brand = requiredElement<HTMLDivElement>(element, ".navigation-rail-brand");
  const sessionsButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='sessions']");
  const settingsButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='settings']");

  brand.append(createPiLogo());
  sessionsButton.append(createIcon("message-square-text"));
  settingsButton.append(createIcon("settings"));

  sessionsButton.addEventListener("click", callbacks.onToggleSessions);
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
