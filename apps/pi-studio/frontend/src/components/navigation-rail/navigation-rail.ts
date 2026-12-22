import "./navigation-rail.css";

import { requiredElement } from "../../lib/dom";
import { createIcon } from "../icon/icon";

export type NavigationRailCallbacks = {
  onToggleBots(): void;
  onOpenSettings(): void;
};

export type NavigationRailView = {
  element: HTMLElement;
  setBotsExpanded(expanded: boolean): void;
};

export function createNavigationRail(callbacks: NavigationRailCallbacks): NavigationRailView {
  const element = document.createElement("nav");
  element.className = "navigation-rail";
  element.setAttribute("aria-label", "主导航");
  element.innerHTML = `
    <div class="navigation-rail-actions">
      <button class="navigation-rail-button" type="button" data-rail-action="bots" aria-label="Bot 列表" aria-expanded="true" title="Bot 列表"></button>
    </div>
    <div class="navigation-rail-footer">
      <button class="navigation-rail-button" type="button" data-rail-action="settings" aria-label="设置" title="设置"></button>
    </div>
  `;

  const botsButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='bots']");
  const settingsButton = requiredElement<HTMLButtonElement>(element, "[data-rail-action='settings']");

  botsButton.append(createIcon("bot"));
  settingsButton.append(createIcon("settings"));

  botsButton.addEventListener("click", callbacks.onToggleBots);
  settingsButton.addEventListener("click", callbacks.onOpenSettings);

  function setBotsExpanded(expanded: boolean): void {
    const label = expanded ? "Bot 列表" : "展开 Bot 列表";
    botsButton.classList.toggle("active", expanded);
    botsButton.setAttribute("aria-expanded", expanded ? "true" : "false");
    botsButton.setAttribute("aria-label", label);
    botsButton.title = label;
  }

  return {
    element,
    setBotsExpanded,
  };
}
