import "./top-navigation.css";

import { requiredElement } from "../../lib/dom";
import type { RightSidebarView } from "../../models/right-sidebar";
import type { Session } from "../../models/session";
import { rightSidebarViewTitles, rightSidebarViews } from "../../state/right-sidebar";
import { formatRunElapsed } from "../../state/run-clock";
import { resolveViewOverflow, visibleViews } from "../../state/view-overflow";
import { createAgentPresetIcon, createIcon, type IconName } from "../icon/icon";
import { createPiLogo } from "../pi-logo/pi-logo";

export type TopNavigationCallbacks = {
  onToggleSessions(): void;
  onTogglePanelView(view: RightSidebarView): void;
};

export type TopNavigationPanelState = {
  view: RightSidebarView;
  open: boolean;
  enabled: boolean;
  /** Shown instead of the view name while the panel cannot be opened. */
  disabledReason: string;
  changeCount: number;
  hasChanges: boolean;
};

export type TopNavigationState = {
  session: Session | undefined;
  presetName?: string;
  panel: TopNavigationPanelState;
  /** 本次运行开始的时间戳，只有运行中的会话才有。 */
  runStartedAt?: number;
};

export type TopNavigationView = {
  element: HTMLElement;
  render(state: TopNavigationState): void;
  setSessionsExpanded(expanded: boolean): void;
  focusSessions(): void;
};

const viewIcons: Readonly<Record<RightSidebarView, IconName>> = {
  changes: "file-diff",
  files: "folder",
  browser: "globe",
  info: "cpu",
};

export function createTopNavigation(callbacks: TopNavigationCallbacks): TopNavigationView {
  const element = document.createElement("nav");
  element.className = "top-navigation";
  element.setAttribute("aria-label", "顶部导航");

  const leading = document.createElement("div");
  leading.className = "top-navigation-leading";
  leading.innerHTML = `
    <span class="top-navigation-brand" title="Pi Studio">
      <span class="top-navigation-brand-icon" aria-hidden="true"></span>
      <span class="top-navigation-brand-name">Pi Studio</span>
    </span>
    <button class="top-navigation-button" type="button" data-top-navigation-action="sessions" aria-label="折叠会话面板" aria-expanded="true" title="折叠会话面板 (Ctrl+B)"></button>
  `;

  const session = document.createElement("div");
  session.className = "top-navigation-session";
  session.innerHTML = `
    <strong class="top-navigation-title">选择一个会话</strong>
    <div class="top-navigation-meta">
      <span class="top-navigation-workspace">
        <span class="top-navigation-workspace-icon" aria-hidden="true" hidden></span>
        <span class="top-navigation-path">创建或选择一个会话开始工作。</span>
      </span>
      <span class="top-navigation-preset" hidden>
        <span class="top-navigation-preset-icon" aria-hidden="true"></span>
        <span class="top-navigation-preset-name"></span>
      </span>
      <span class="top-navigation-state" hidden></span>
    </div>
  `;

  const trailing = document.createElement("div");
  trailing.className = "top-navigation-trailing";
  const viewButtons = new Map<RightSidebarView, HTMLButtonElement>();
  for (const view of rightSidebarViews) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "top-navigation-button top-navigation-view-button";
    button.dataset.topNavigationView = view;
    button.setAttribute("aria-label", rightSidebarViewTitles[view]);
    button.setAttribute("aria-pressed", "false");
    button.title = rightSidebarViewTitles[view];
    button.append(createIcon(viewIcons[view]));
    if (view === "changes") {
      const dot = document.createElement("span");
      dot.className = "top-navigation-view-dot";
      dot.hidden = true;
      button.append(dot);
    }
    button.addEventListener("click", (event) => activate(view, button, event));
    viewButtons.set(view, button);
    trailing.append(button);
  }

  const overflowButton = document.createElement("button");
  overflowButton.type = "button";
  overflowButton.className = "top-navigation-button top-navigation-overflow-button";
  overflowButton.setAttribute("aria-label", "更多面板");
  overflowButton.setAttribute("aria-haspopup", "menu");
  overflowButton.setAttribute("aria-expanded", "false");
  overflowButton.title = "更多面板";
  overflowButton.hidden = true;
  overflowButton.append(createIcon("more-horizontal"));
  overflowButton.addEventListener("click", () => {
    if (menuOpen) closeMenu();
    else openMenu();
  });

  const menu = document.createElement("div");
  menu.className = "top-navigation-overflow-menu";
  menu.dataset.dropdownMenu = "";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "工作区面板");
  menu.setAttribute("aria-hidden", "true");
  menu.toggleAttribute("inert", true);
  const menuClip = document.createElement("div");
  menuClip.className = "top-navigation-overflow-clip";
  menuClip.dataset.dropdownClip = "";
  const menuInner = document.createElement("div");
  menuInner.className = "top-navigation-overflow-inner";
  menuInner.dataset.dropdownInner = "";
  const menuItems = new Map<RightSidebarView, HTMLButtonElement>();
  for (const view of rightSidebarViews) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "top-navigation-overflow-item";
    item.setAttribute("role", "menuitem");
    item.setAttribute("aria-current", "false");
    const icon = document.createElement("span");
    icon.className = "top-navigation-overflow-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.append(createIcon(viewIcons[view]));
    const label = document.createElement("span");
    label.className = "top-navigation-overflow-label";
    label.textContent = rightSidebarViewTitles[view];
    item.append(icon, label);
    if (view === "changes") {
      const hint = document.createElement("span");
      hint.className = "top-navigation-overflow-hint";
      hint.hidden = true;
      item.append(hint);
    }
    item.addEventListener("click", (event) => activate(view, item, event));
    menuItems.set(view, item);
    menuInner.append(item);
  }
  menuClip.append(menuInner);
  menu.append(menuClip);

  trailing.append(overflowButton, menu);
  element.append(leading, session, trailing);

  const brandIcon = requiredElement<HTMLElement>(element, ".top-navigation-brand-icon");
  const sessionsButton = requiredElement<HTMLButtonElement>(element, "[data-top-navigation-action='sessions']");
  const title = requiredElement<HTMLElement>(element, ".top-navigation-title");
  const workspace = requiredElement<HTMLElement>(element, ".top-navigation-workspace");
  const workspaceIcon = requiredElement<HTMLElement>(element, ".top-navigation-workspace-icon");
  const path = requiredElement<HTMLElement>(element, ".top-navigation-path");
  const preset = requiredElement<HTMLElement>(element, ".top-navigation-preset");
  const presetIcon = requiredElement<HTMLElement>(element, ".top-navigation-preset-icon");
  const presetName = requiredElement<HTMLElement>(element, ".top-navigation-preset-name");
  const stateBadge = requiredElement<HTMLElement>(element, ".top-navigation-state");
  const changeDot = requiredElement<HTMLElement>(element, ".top-navigation-view-dot");
  const changeHint = requiredElement<HTMLElement>(element, ".top-navigation-overflow-hint");

  brandIcon.append(createPiLogo());
  sessionsButton.append(createIcon("panel-left-close"));
  workspaceIcon.append(createIcon("folder"));
  presetIcon.append(createAgentPresetIcon());
  sessionsButton.addEventListener("click", callbacks.onToggleSessions);

  let panelState: TopNavigationPanelState = {
    view: "changes",
    open: false,
    enabled: false,
    disabledReason: "",
    changeCount: 0,
    hasChanges: false,
  };
  let level = 0;
  let menuOpen = false;
  let runningSince: number | undefined;
  let runningTimer: number | undefined;

  function runningText(startedAt: number): string {
    return `运行中 · ${formatRunElapsed(Date.now() - startedAt)}`;
  }

  function setRunningText(startedAt: number): void {
    runningSince = startedAt;
    stateBadge.textContent = runningText(startedAt);
    if (runningTimer !== undefined) return;
    runningTimer = window.setInterval(() => {
      if (runningSince === undefined) return;
      stateBadge.textContent = runningText(runningSince);
    }, 1000);
  }

  function stopRunningText(): void {
    runningSince = undefined;
    if (runningTimer === undefined) return;
    window.clearInterval(runningTimer);
    runningTimer = undefined;
  }

  function activate(view: RightSidebarView, target: HTMLElement, event: MouseEvent): void {
    const collapsing = panelState.enabled && panelState.open && panelState.view === view;
    closeMenu();
    if (collapsing) {
      // A closed panel must not leave its button pressed or focused.
      panelState = { ...panelState, open: false };
      target.setAttribute("aria-pressed", "false");
      target.setAttribute("aria-current", "false");
      if (event.detail > 0) target.blur();
    }
    callbacks.onTogglePanelView(view);
  }

  function openMenu(): void {
    menuOpen = true;
    menu.dataset.dropdownOpen = "true";
    menu.toggleAttribute("inert", false);
    menu.setAttribute("aria-hidden", "false");
    overflowButton.setAttribute("aria-expanded", "true");
  }

  function closeMenu(): void {
    if (!menuOpen) return;
    menuOpen = false;
    menu.dataset.dropdownOpen = "false";
    menu.toggleAttribute("inert", true);
    menu.setAttribute("aria-hidden", "true");
    overflowButton.setAttribute("aria-expanded", "false");
  }

  document.addEventListener("pointerdown", (event) => {
    if (!menuOpen) return;
    if (event.target instanceof Node && element.contains(event.target)) return;
    closeMenu();
  });

  document.addEventListener("keydown", (event) => {
    if (!menuOpen || event.key !== "Escape") return;
    event.stopPropagation();
    closeMenu();
    overflowButton.focus();
  });

  menu.addEventListener("keydown", (event) => {
    if (!menuOpen || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    const items = Array.from(menuItems.values()).filter((item) => !item.disabled);
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = index < 0 ? 0 : (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
    items[next]?.focus();
  });

  function applyLevel(next: number): void {
    level = next;
    const visible = visibleViews(level, panelState.view);
    for (const [view, button] of viewButtons) button.hidden = !visible.includes(view);
    overflowButton.hidden = level === 0;
    if (level === 0) closeMenu();
  }

  /** Natural width of the centered session block, without truncation. */
  function centerNeeded(): number {
    const targets = [session, ...Array.from(session.children).filter((child): child is HTMLElement => child instanceof HTMLElement)];
    const previous = targets.map((node) => [node.style.flexShrink, node.style.width] as const);
    session.style.flexShrink = "0";
    session.style.width = "max-content";
    for (const node of targets.slice(1)) node.style.flexShrink = "0";
    const width = session.offsetWidth;
    targets.forEach((node, index) => {
      node.style.flexShrink = previous[index]?.[0] ?? "";
      node.style.width = previous[index]?.[1] ?? "";
    });
    return width;
  }

  function fitOverflow(): void {
    if (element.offsetParent === null) return;
    applyLevel(resolveViewOverflow(level, applyLevel, () => session.clientWidth + 1 < centerNeeded()));
  }

  function renderPanel(): void {
    const { view, open, enabled, disabledReason, changeCount, hasChanges } = panelState;
    for (const [name, button] of viewButtons) {
      button.disabled = !enabled;
      button.setAttribute("aria-pressed", String(enabled && open && view === name));
      button.title = enabled ? rightSidebarViewTitles[name] : disabledReason;
    }
    changeDot.hidden = !(enabled && hasChanges);
    for (const [name, item] of menuItems) {
      item.disabled = !enabled;
      item.setAttribute("aria-current", String(enabled && open && view === name));
      item.title = enabled ? "" : disabledReason;
    }
    changeHint.hidden = !(enabled && hasChanges);
    changeHint.textContent = enabled && hasChanges ? String(changeCount) : "";
    overflowButton.disabled = !enabled;
    overflowButton.title = enabled ? "更多面板" : disabledReason;
  }

  function render(state: TopNavigationState): void {
    const current = state.session;
    const titleText = current ? current.name || "未命名会话" : "选择一个会话";
    title.textContent = titleText;
    title.title = current ? titleText : "";
    workspaceIcon.hidden = !current?.projectPath;
    path.textContent = current?.projectPath ?? "创建或选择一个会话开始工作。";
    workspace.title = current?.projectPath ?? "";

    const presetText = current ? (state.presetName ?? "").trim() : "";
    preset.hidden = presetText.length === 0;
    if (presetText.length > 0) {
      presetName.textContent = presetText;
      preset.title = current?.tools?.length ? `${presetText} · ${current.tools.join(", ")}` : presetText;
    } else {
      presetName.textContent = "";
      preset.title = "";
    }

    // 只有运行中才显示状态文字，其他状态不显示任何状态元素。
    const running = Boolean(current) && current!.state === "busy";
    stateBadge.hidden = !running;
    if (running) setRunningText(state.runStartedAt ?? Date.now());
    else stopRunningText();

    const viewChanged = state.panel.view !== panelState.view;
    panelState = state.panel;
    renderPanel();
    if (viewChanged) applyLevel(level);
    fitOverflow();
  }

  const observer = new ResizeObserver(() => fitOverflow());
  observer.observe(element);

  function setSessionsExpanded(expanded: boolean): void {
    const label = expanded ? "折叠会话面板" : "展开会话面板";
    sessionsButton.setAttribute("aria-label", label);
    sessionsButton.setAttribute("aria-expanded", expanded ? "true" : "false");
    sessionsButton.title = `${label} (Ctrl+B)`;
    sessionsButton.replaceChildren(createIcon(expanded ? "panel-left-close" : "panel-left-open"));
  }

  return {
    element,
    render,
    setSessionsExpanded,
    focusSessions() {
      sessionsButton.focus();
    },
  };
}
