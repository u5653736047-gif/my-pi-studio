import { gitStatusClass, gitStatusTitle } from "../../state/right-sidebar";
import { createIcon, type IconName } from "../icon/icon";

/** Icon-only button used across the right sidebar views. */
export function createIconButton(icon: IconName, label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "right-sidebar-icon-button";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(createIcon(icon));
  button.addEventListener("click", onClick);
  return button;
}

export function createEmptyState(icon: IconName, title: string, hint: string): HTMLElement {
  const empty = document.createElement("div");
  empty.className = "right-sidebar-empty";

  const iconWrap = document.createElement("span");
  iconWrap.className = "right-sidebar-empty-icon";
  iconWrap.setAttribute("aria-hidden", "true");
  iconWrap.append(createIcon(icon));

  const strong = document.createElement("strong");
  strong.textContent = title;

  const text = document.createElement("span");
  text.textContent = hint;

  empty.append(iconWrap, strong, text);
  return empty;
}

export function createStatusBadge(letter: string): HTMLElement | null {
  if (!letter) return null;
  const badge = document.createElement("span");
  badge.className = `right-sidebar-status ${gitStatusClass(letter)}`.trim();
  badge.title = gitStatusTitle(letter);
  badge.textContent = letter;
  return badge;
}

export function createStats(added: number, removed: number): HTMLElement {
  const stats = document.createElement("span");
  stats.className = "right-sidebar-stats";
  const addedText = document.createElement("span");
  addedText.className = "right-sidebar-stat-added";
  addedText.textContent = `+${added}`;
  const removedText = document.createElement("span");
  removedText.className = "right-sidebar-stat-removed";
  removedText.textContent = `-${removed}`;
  stats.append(addedText, removedText);
  return stats;
}
