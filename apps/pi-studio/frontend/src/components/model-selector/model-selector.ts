import "./model-selector.css";

import { requiredElement } from "../../lib/dom";
import { createIcon, type IconName } from "../icon/icon";
import type { ModelProvider, ModelSelection, ProviderModel } from "../../models/model";

export type ModelSelectorState = {
  providers: ModelProvider[];
  selection: ModelSelection | null;
  loading: boolean;
  error: string;
  enabled: boolean;
};

export type ModelSelectorCallbacks = {
  onOpen(): void;
  onSelect(selection: ModelSelection): void;
  onOpenSettings(): void;
};

export type ModelSelectorView = {
  element: HTMLElement;
  render(state: ModelSelectorState): void;
  close(): void;
  readonly isOpen: boolean;
};

type SelectorStep =
  | { type: "providers" }
  | { type: "models"; providerId: string }
  | { type: "levels"; providerId: string; modelId: string };

const initialState: ModelSelectorState = {
  providers: [],
  selection: null,
  loading: false,
  error: "",
  enabled: true,
};

export function createModelSelector(callbacks: ModelSelectorCallbacks): ModelSelectorView {
  const element = document.createElement("div");
  element.className = "model-selector";
  element.innerHTML = `
    <button class="button subtle model-selector-trigger" type="button" data-model-trigger aria-haspopup="menu" aria-expanded="false">
      <span class="model-selector-trigger-label" data-model-trigger-label>选择模型</span>
      <span class="model-selector-trigger-chevron" aria-hidden="true"></span>
    </button>
    <div class="model-selector-menu" data-model-menu data-dropdown-menu role="menu" aria-label="模型选择器">
      <div class="model-selector-menu-clip" data-dropdown-clip>
        <div class="model-selector-menu-inner" data-dropdown-inner>
          <div class="model-selector-header">
            <button class="model-selector-back" type="button" data-model-back aria-label="返回" hidden></button>
            <div class="model-selector-heading">
              <strong data-model-title>模型服务</strong>
              <span data-model-subtitle>选择已配置的模型服务</span>
            </div>
          </div>
          <div class="model-selector-error hidden" data-model-error role="alert"></div>
          <div class="model-selector-items" data-model-items></div>
        </div>
      </div>
    </div>
  `;

  const trigger = requiredElement<HTMLButtonElement>(element, "[data-model-trigger]");
  const triggerLabel = requiredElement<HTMLSpanElement>(element, "[data-model-trigger-label]");
  const menu = requiredElement<HTMLDivElement>(element, "[data-model-menu]");
  const backButton = requiredElement<HTMLButtonElement>(element, "[data-model-back]");
  const title = requiredElement<HTMLElement>(element, "[data-model-title]");
  const subtitle = requiredElement<HTMLSpanElement>(element, "[data-model-subtitle]");
  const error = requiredElement<HTMLDivElement>(element, "[data-model-error]");
  const items = requiredElement<HTMLDivElement>(element, "[data-model-items]");

  requiredElement(element, ".model-selector-trigger-chevron").append(createIcon("chevron-down"));
  backButton.append(createIcon("chevron-left"));

  let state = initialState;
  let open = false;
  let step: SelectorStep = { type: "providers" };
  let lastProviders: ModelProvider[] | null = null;
  let lastRenderKey = "";

  trigger.addEventListener("click", () => {
    if (open) close();
    else openMenu();
  });
  backButton.addEventListener("click", goBack);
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
      return;
    }
    if (event.key === "ArrowLeft" && step.type !== "providers") {
      event.preventDefault();
      goBack();
    }
  });

  function openMenu(): void {
    if (!state.enabled) return;
    open = true;
    step = state.selection
      ? {
          type: "levels",
          providerId: state.selection.providerId,
          modelId: state.selection.modelId,
        }
      : { type: "providers" };
    draw();
    callbacks.onOpen();
  }

  function close(): void {
    if (!open) return;
    open = false;
    draw();
  }

  function goBack(): void {
    if (step.type === "levels") {
      step = { type: "models", providerId: step.providerId };
    } else {
      step = { type: "providers" };
    }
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

  function render(nextState: ModelSelectorState): void {
    const selection = nextState.selection;
    const selectionKey = selection
      ? `${selection.providerId}/${selection.modelId}/${selection.thinkingLevel}`
      : "";
    const renderKey = [
      selectionKey,
      nextState.loading ? "1" : "0",
      nextState.error,
      nextState.enabled ? "1" : "0",
    ].join("\n");
    const unchanged = lastProviders === nextState.providers && lastRenderKey === renderKey;
    state = nextState;
    if (unchanged) return;
    lastProviders = nextState.providers;
    lastRenderKey = renderKey;
    renderTrigger();
    if (open) draw();
  }

  function renderTrigger(): void {
    trigger.disabled = !state.enabled;
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    const selection = state.selection;
    if (!selection) {
      triggerLabel.textContent = state.loading && state.providers.length === 0 ? "加载模型…" : "选择模型";
      trigger.title = "选择模型";
      return;
    }
    const provider = findProvider(selection.providerId);
    const model = findModel(selection.providerId, selection.modelId);
    const modelName = model?.name || selection.modelId;
    const levelLabel = thinkingLevelLabel(selection.thinkingLevel);
    triggerLabel.textContent = `${modelName} · ${levelLabel}`;
    trigger.title = `${provider?.name ?? selection.providerId} / ${modelName} / ${levelLabel}`;
  }

  function draw(): void {
    menu.dataset.dropdownOpen = open ? "true" : "false";
    menu.toggleAttribute("inert", !open);
    menu.setAttribute("aria-hidden", open ? "false" : "true");
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    if (!open) return;

    if (!state.loading && state.providers.length > 0) {
      if ((step.type === "models" || step.type === "levels") && !findProvider(step.providerId)) {
        step = { type: "providers" };
      }
      if (step.type === "levels" && !findModel(step.providerId, step.modelId)) {
        step = { type: "models", providerId: step.providerId };
      }
    }

    renderHeader();
    error.textContent = state.error;
    error.classList.toggle("hidden", state.error.length === 0);
    items.replaceChildren();

    if (state.error.length > 0) {
      items.append(createRetryButton());
    }
    if (state.loading && state.providers.length === 0) {
      items.append(createMessage("正在加载模型服务…"));
      scheduleFocus();
      return;
    }
    if (step.type === "providers") drawProviders();
    if (step.type === "models") drawModels(step.providerId);
    if (step.type === "levels") drawThinkingLevels(step.providerId, step.modelId);
    scheduleFocus();
  }

  function renderHeader(): void {
    backButton.hidden = step.type === "providers";
    if (step.type === "providers") {
      title.textContent = "模型服务";
      subtitle.textContent = "选择已配置的模型服务";
      return;
    }
    const provider = findProvider(step.providerId);
    if (step.type === "models") {
      title.textContent = provider?.name ?? step.providerId;
      subtitle.textContent = "选择模型";
      return;
    }
    const model = findModel(step.providerId, step.modelId);
    title.textContent = model?.name ?? step.modelId;
    subtitle.textContent = `${provider?.name ?? step.providerId} · 选择思考强度`;
  }

  function drawProviders(): void {
    if (state.providers.length === 0) {
      items.append(createMessage("还没有已配置的模型服务。"));
      const settings = document.createElement("button");
      settings.type = "button";
      settings.className = "button subtle model-selector-settings";
      settings.textContent = "打开设置";
      settings.addEventListener("click", () => {
        close();
        callbacks.onOpenSettings();
      });
      items.append(settings);
      return;
    }
    for (const provider of state.providers) {
      const button = createItem({
        title: provider.name,
        meta: provider.id,
        trailing: "chevron-right",
        active: state.selection?.providerId === provider.id,
      });
      button.addEventListener("click", () => {
        step = { type: "models", providerId: provider.id };
        draw();
      });
      items.append(button);
    }
  }

  function drawModels(providerId: string): void {
    const provider = findProvider(providerId);
    if (!provider) return;
    if (provider.models.length === 0) {
      items.append(createMessage("这个模型服务没有可用模型。"));
      return;
    }
    for (const model of provider.models) {
      const button = createItem({
        title: model.name,
        meta: model.id,
        trailing: "chevron-right",
        active: state.selection?.providerId === providerId && state.selection.modelId === model.id,
      });
      button.addEventListener("click", () => {
        step = { type: "levels", providerId, modelId: model.id };
        draw();
      });
      items.append(button);
    }
  }

  function drawThinkingLevels(providerId: string, modelId: string): void {
    const model = findModel(providerId, modelId);
    if (!model) return;
    for (const level of model.thinkingLevels) {
      const current = isCurrentSelection(providerId, modelId, level);
      const button = createItem({
        title: thinkingLevelLabel(level),
        meta: level,
        trailing: current ? "check" : undefined,
        active: current,
        current,
      });
      button.addEventListener("click", () => {
        callbacks.onSelect({ providerId, modelId, thinkingLevel: level });
        close();
      });
      items.append(button);
    }
    if (model.thinkingLevels.length === 0) {
      items.append(createMessage("这个模型没有可选择的思考强度。"));
    }
  }

  function createItem(input: {
    title: string;
    meta: string;
    trailing?: IconName;
    active: boolean;
    current?: boolean;
  }): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `model-selector-item${input.active ? " active" : ""}`;
    button.setAttribute("role", "menuitem");
    if (input.current) button.setAttribute("aria-current", "true");

    const main = document.createElement("span");
    main.className = "model-selector-item-main";
    const titleText = document.createElement("span");
    titleText.className = "model-selector-item-title";
    titleText.textContent = input.title;
    const meta = document.createElement("span");
    meta.className = "model-selector-item-meta";
    meta.textContent = input.meta;
    main.append(titleText, meta);

    const trailing = document.createElement("span");
    trailing.className = "model-selector-item-trailing";
    trailing.setAttribute("aria-hidden", "true");
    if (input.trailing) trailing.append(createIcon(input.trailing));
    button.append(main, trailing);
    return button;
  }

  function createRetryButton(): HTMLButtonElement {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "button subtle model-selector-retry";
    retry.textContent = "重试";
    retry.addEventListener("click", () => {
      callbacks.onOpen();
    });
    return retry;
  }

  function createMessage(text: string): HTMLDivElement {
    const message = document.createElement("div");
    message.className = "model-selector-message";
    message.textContent = text;
    return message;
  }

  function findProvider(providerId: string): ModelProvider | undefined {
    return state.providers.find((provider) => provider.id === providerId);
  }

  function findModel(providerId: string, modelId: string): ProviderModel | undefined {
    return findProvider(providerId)?.models.find((model) => model.id === modelId);
  }

  function isCurrentSelection(providerId: string, modelId: string, level: string): boolean {
    return state.selection?.providerId === providerId
      && state.selection.modelId === modelId
      && state.selection.thinkingLevel === level;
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

function thinkingLevelLabel(level: string): string {
  switch (level) {
    case "off":
      return "关闭";
    case "minimal":
      return "最小";
    case "low":
      return "低";
    case "medium":
      return "中";
    case "high":
      return "高";
    case "xhigh":
      return "很高";
    case "max":
      return "最大";
    default:
      return level;
  }
}
