import "./preset-selector.css";

import { requiredElement } from "../../lib/dom";
import type { AgentPreset } from "../../models/preset";
import { defaultFallbackTools, presetToolSummary, summarizePresetTools } from "../../state/presets";
import { createAgentPresetIcon, createIcon, createToolIcon } from "../icon/icon";

export type PresetSelectorState = {
  presets: AgentPreset[];
  selectedPresetId: string | null;
  loading: boolean;
  error: string;
  visible: boolean;
  enabled: boolean;
};

export type PresetSelectorCallbacks = {
  onOpen(): void;
  onSelect(presetId: string | null): void;
  onOpenSettings(): void;
};

export type PresetSelectorView = {
  element: HTMLElement;
  render(state: PresetSelectorState): void;
  close(): void;
  readonly isOpen: boolean;
};

const initialState: PresetSelectorState = {
  presets: [],
  selectedPresetId: null,
  loading: false,
  error: "",
  visible: false,
  enabled: true,
};

export function createPresetSelector(callbacks: PresetSelectorCallbacks): PresetSelectorView {
  const element = document.createElement("div");
  element.className = "preset-selector";
  element.hidden = true;
  element.innerHTML = `
    <button class="button subtle preset-selector-trigger" type="button" data-preset-trigger aria-haspopup="menu" aria-expanded="false">
      <span class="preset-selector-trigger-icon" aria-hidden="true"></span>
      <span class="preset-selector-trigger-label" data-preset-trigger-label>默认工具</span>
      <span class="preset-selector-trigger-chevron" aria-hidden="true"></span>
    </button>
    <div class="preset-selector-menu" data-preset-menu data-dropdown-menu role="menu" aria-label="Agent 预设选择器">
      <div class="preset-selector-menu-clip" data-dropdown-clip>
        <div class="preset-selector-menu-inner" data-dropdown-inner>
          <div class="preset-selector-header">
            <strong>Agent 预设</strong>
            <span>仅在创建新会话时生效</span>
          </div>
          <div class="preset-selector-error hidden" data-preset-error role="alert"></div>
          <div class="preset-selector-items" data-preset-items></div>
          <div class="preset-selector-footer">
            <button class="button subtle preset-selector-manage" type="button" data-preset-manage>管理预设</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const trigger = requiredElement<HTMLButtonElement>(element, "[data-preset-trigger]");
  const triggerLabel = requiredElement<HTMLSpanElement>(element, "[data-preset-trigger-label]");
  const menu = requiredElement<HTMLDivElement>(element, "[data-preset-menu]");
  const error = requiredElement<HTMLDivElement>(element, "[data-preset-error]");
  const items = requiredElement<HTMLDivElement>(element, "[data-preset-items]");
  const manageButton = requiredElement<HTMLButtonElement>(element, "[data-preset-manage]");

  requiredElement(element, ".preset-selector-trigger-icon").append(createAgentPresetIcon());
  requiredElement(element, ".preset-selector-trigger-chevron").append(createIcon("chevron-down"));

  let state = initialState;
  let open = false;
  let lastPresets: AgentPreset[] | null = null;
  let lastRenderKey = "";

  trigger.addEventListener("click", () => {
    if (open) close();
    else openMenu();
  });
  manageButton.addEventListener("click", () => {
    close();
    callbacks.onOpenSettings();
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
    if (!state.visible || !state.enabled) return;
    open = true;
    draw();
    callbacks.onOpen();
  }

  function close(): void {
    if (!open) return;
    open = false;
    draw();
  }

  function itemButtons(): HTMLButtonElement[] {
    return Array.from(items.querySelectorAll<HTMLButtonElement>("button"));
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

  function render(nextState: PresetSelectorState): void {
    const renderKey = [
      nextState.selectedPresetId ?? "",
      nextState.loading ? "1" : "0",
      nextState.error,
      nextState.visible ? "1" : "0",
      nextState.enabled ? "1" : "0",
    ].join("\n");
    const unchanged = lastPresets === nextState.presets && lastRenderKey === renderKey;
    state = nextState;
    if (unchanged) return;
    lastPresets = nextState.presets;
    lastRenderKey = renderKey;
    element.hidden = !state.visible;
    if (!state.visible && open) open = false;
    renderTrigger();
    draw();
  }

  function renderTrigger(): void {
    trigger.disabled = !state.enabled;
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    const selected = state.selectedPresetId
      ? state.presets.find((preset) => preset.id === state.selectedPresetId)
      : undefined;
    if (!selected) {
      triggerLabel.textContent = "默认工具";
      trigger.title = `默认工具 (${summarizePresetTools(defaultFallbackTools)})`;
      return;
    }
    triggerLabel.textContent = selected.name;
    trigger.title = `${selected.name} · ${selected.tools.join(", ")}`;
  }

  function draw(): void {
    menu.dataset.dropdownOpen = open ? "true" : "false";
    menu.toggleAttribute("inert", !open);
    menu.setAttribute("aria-hidden", open ? "false" : "true");
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    if (!open) return;

    error.textContent = state.error;
    error.classList.toggle("hidden", state.error.length === 0);
    items.replaceChildren();

    if (state.error.length > 0) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "button subtle preset-selector-retry";
      retry.textContent = "重试";
      retry.addEventListener("click", () => callbacks.onOpen());
      items.append(retry);
    }

    if (state.loading && state.presets.length === 0) {
      const loading = document.createElement("div");
      loading.className = "preset-selector-message";
      loading.textContent = "正在加载预设…";
      items.append(loading);
      return;
    }

    const defaultActive = state.selectedPresetId === null;
    items.append(createOption({
      title: "默认工具",
      tools: defaultFallbackTools,
      active: defaultActive,
      onClick: () => {
        callbacks.onSelect(null);
        close();
      },
    }));

    for (const preset of state.presets) {
      const active = state.selectedPresetId === preset.id;
      items.append(createOption({
        title: preset.name,
        tools: preset.tools,
        active,
        onClick: () => {
          callbacks.onSelect(preset.id);
          close();
        },
      }));
    }

    if (state.presets.length === 0) {
      const empty = document.createElement("div");
      empty.className = "preset-selector-message";
      empty.textContent = "还没有自定义预设。";
      items.append(empty);
    }
    scheduleFocus();
  }

  function createOption(input: {
    title: string;
    tools: readonly string[];
    active: boolean;
    onClick: () => void;
  }): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `preset-selector-item${input.active ? " active" : ""}`;
    button.setAttribute("role", "menuitem");
    if (input.active) button.setAttribute("aria-current", "true");

    const main = document.createElement("span");
    main.className = "preset-selector-item-main";
    const heading = document.createElement("span");
    heading.className = "preset-selector-item-heading";
    const title = document.createElement("span");
    title.className = "preset-selector-item-title";
    title.textContent = input.title;
    const summary = presetToolSummary(input.tools);
    const toolIcons = document.createElement("span");
    toolIcons.className = "preset-selector-item-tool-icons";
    toolIcons.setAttribute("aria-hidden", "true");
    for (const tool of summary.visibleTools) {
      const icon = document.createElement("span");
      icon.className = "preset-selector-item-tool-icon";
      icon.title = tool;
      icon.append(createToolIcon(tool));
      toolIcons.append(icon);
    }
    heading.append(title, toolIcons);
    const meta = document.createElement("span");
    meta.className = "preset-selector-item-meta";
    meta.textContent = summarizePresetTools(input.tools);
    main.append(heading, meta);

    const trailing = document.createElement("span");
    trailing.className = "preset-selector-item-trailing";
    trailing.setAttribute("aria-hidden", "true");
    if (input.active) trailing.append(createIcon("check"));

    button.append(main, trailing);
    button.addEventListener("click", input.onClick);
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
