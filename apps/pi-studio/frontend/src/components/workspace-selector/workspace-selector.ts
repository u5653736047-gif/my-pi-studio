import "./workspace-selector.css";

import { requiredElement } from "../../lib/dom";
import { sessionWorkspaceKey, type WorkspaceOption } from "../../state/sessions";
import { createIcon } from "../icon/icon";

export type WorkspaceSelectorState = {
  options: WorkspaceOption[];
  currentPath: string;
  visible: boolean;
  enabled: boolean;
};

export type WorkspaceSelectorCallbacks = {
  onSelectWorkspace(projectPath: string): void;
  onPickWorkspace(): void;
};

export type WorkspaceSelectorView = {
  element: HTMLElement;
  render(state: WorkspaceSelectorState): void;
  close(): void;
  readonly isOpen: boolean;
};

const initialState: WorkspaceSelectorState = {
  options: [],
  currentPath: "",
  visible: false,
  enabled: true,
};

export function createWorkspaceSelector(callbacks: WorkspaceSelectorCallbacks): WorkspaceSelectorView {
  const element = document.createElement("div");
  element.className = "workspace-selector";
  element.hidden = true;
  element.innerHTML = `
    <button class="workspace-selector-trigger" type="button" data-workspace-trigger aria-haspopup="menu" aria-expanded="false">
      <span class="workspace-selector-trigger-icon" aria-hidden="true"></span>
      <span class="workspace-selector-trigger-label" data-workspace-trigger-label></span>
      <span class="workspace-selector-trigger-chevron" aria-hidden="true"></span>
    </button>
    <div class="workspace-selector-menu" data-workspace-menu data-dropdown-menu role="menu" aria-label="工作区选择器">
      <div class="workspace-selector-menu-clip" data-dropdown-clip>
        <div class="workspace-selector-menu-inner" data-dropdown-inner>
          <div class="workspace-selector-header">
            <strong>工作区</strong>
            <span>切换当前草稿的目标目录</span>
          </div>
          <div class="workspace-selector-items" data-workspace-items></div>
          <div class="workspace-selector-footer">
            <button class="button subtle workspace-selector-pick" type="button" data-workspace-pick>选择新工作区</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const trigger = requiredElement<HTMLButtonElement>(element, "[data-workspace-trigger]");
  const triggerLabel = requiredElement<HTMLSpanElement>(element, "[data-workspace-trigger-label]");
  const menu = requiredElement<HTMLDivElement>(element, "[data-workspace-menu]");
  const items = requiredElement<HTMLDivElement>(element, "[data-workspace-items]");
  const pickButton = requiredElement<HTMLButtonElement>(element, "[data-workspace-pick]");

  requiredElement(element, ".workspace-selector-trigger-icon").append(createIcon("folder"));
  requiredElement(element, ".workspace-selector-trigger-chevron").append(createIcon("chevron-down"));
  pickButton.prepend(createIcon("plus"));

  let state = initialState;
  let open = false;
  let lastRenderKey = "";

  trigger.addEventListener("click", () => {
    if (open) close();
    else openMenu();
  });
  pickButton.addEventListener("click", () => {
    close();
    callbacks.onPickWorkspace();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!open) return;
    if (event.target instanceof Node && element.contains(event.target)) return;
    close();
  });
  document.addEventListener("keydown", (event) => {
    if (!open || event.key !== "Escape") return;
    event.stopPropagation();
    close();
    trigger.focus();
  });
  menu.addEventListener("keydown", (event) => {
    if (!open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      focusItemAt(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      focusItemAt(itemButtons().length - 1);
    }
  });

  function openMenu(): void {
    if (!isVisible() || !state.enabled) return;
    open = true;
    draw();
  }

  function close(): void {
    if (!open) return;
    open = false;
    draw();
  }

  function itemButtons(): HTMLButtonElement[] {
    return Array.from(menu.querySelectorAll<HTMLButtonElement>("button"));
  }

  function focusItemAt(index: number): void {
    itemButtons()[index]?.focus();
  }

  function moveFocus(delta: number): void {
    const buttons = itemButtons();
    if (buttons.length === 0) return;
    const current = buttons.findIndex((button) => button === document.activeElement);
    const next = current < 0
      ? (delta > 0 ? 0 : buttons.length - 1)
      : (current + delta + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  function scheduleFocus(): void {
    requestAnimationFrame(() => {
      if (!open) return;
      const buttons = itemButtons();
      const active = buttons.find((button) => button.classList.contains("active"));
      (active ?? buttons[0])?.focus();
    });
  }

  function render(nextState: WorkspaceSelectorState): void {
    const renderKey = [
      nextState.currentPath,
      nextState.visible ? "1" : "0",
      nextState.enabled ? "1" : "0",
      ...nextState.options.map((option) => `${option.projectPath}\n${option.name}`),
    ].join("\n");
    const unchanged = lastRenderKey === renderKey;
    state = nextState;
    if (unchanged) return;
    lastRenderKey = renderKey;
    element.hidden = !isVisible();
    if (!isVisible()) open = false;
    renderTrigger();
    draw();
  }

  function isVisible(): boolean {
    return state.visible && state.currentPath.trim().length > 0;
  }

  function renderTrigger(): void {
    trigger.disabled = !state.enabled;
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    triggerLabel.textContent = state.currentPath;
    trigger.title = state.currentPath;
    trigger.setAttribute("aria-label", `当前工作区 ${state.currentPath}，点击切换工作区`);
  }

  function draw(): void {
    menu.dataset.dropdownOpen = open ? "true" : "false";
    menu.toggleAttribute("inert", !open);
    menu.setAttribute("aria-hidden", open ? "false" : "true");
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    if (!open) return;

    items.replaceChildren();
    if (state.options.length === 0) {
      const empty = document.createElement("div");
      empty.className = "workspace-selector-message";
      empty.textContent = "还没有可切换的工作区。";
      items.append(empty);
    }

    const currentKey = sessionWorkspaceKey(state.currentPath);
    for (const option of state.options) {
      const active = sessionWorkspaceKey(option.projectPath) === currentKey;
      items.append(createOption(option, active));
    }
    scheduleFocus();
  }

  function createOption(option: WorkspaceOption, active: boolean): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `workspace-selector-item${active ? " active" : ""}`;
    button.setAttribute("role", "menuitem");
    if (active) button.setAttribute("aria-current", "true");

    const main = document.createElement("span");
    main.className = "workspace-selector-item-main";
    const title = document.createElement("span");
    title.className = "workspace-selector-item-title";
    title.textContent = option.name;
    const path = document.createElement("span");
    path.className = "workspace-selector-item-path";
    path.textContent = option.projectPath;
    main.append(title, path);

    const trailing = document.createElement("span");
    trailing.className = "workspace-selector-item-trailing";
    trailing.setAttribute("aria-hidden", "true");
    if (active) trailing.append(createIcon("check"));
    button.append(main, trailing);
    button.addEventListener("click", () => {
      close();
      if (!active) callbacks.onSelectWorkspace(option.projectPath);
    });
    return button;
  }

  return {
    element,
    render,
    close,
    get isOpen() {
      return open;
    },
  };
}
