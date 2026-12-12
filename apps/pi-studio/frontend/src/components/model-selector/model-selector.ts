import "./model-selector.css";

import { requiredElement } from "../../lib/dom";
import { clampRatio, levelIndexForRatio, ratioForLevelIndex } from "../../state/thinking-level";
import type { ModelProvider, ModelSelection, ProviderModel } from "../../models/model";
import { createIcon } from "../icon/icon";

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
  open(): void;
  close(): void;
  readonly isOpen: boolean;
};

const initialState: ModelSelectorState = {
  providers: [],
  selection: null,
  loading: false,
  error: "",
  enabled: true,
};

/** 吸附动画的时长，和 model-selector.css 里的过渡保持一致。 */
const snapDuration = 300;

export function createModelSelector(callbacks: ModelSelectorCallbacks): ModelSelectorView {
  const element = document.createElement("div");
  element.className = "model-selector";
  element.innerHTML = `
    <button class="model-selector-trigger" type="button" data-model-trigger aria-haspopup="true" aria-expanded="false" aria-label="选择模型">
      <span class="model-selector-trigger-label" data-model-trigger-label>选择模型</span>
      <span class="model-selector-trigger-level" data-model-trigger-level></span>
    </button>
    <div class="model-selector-menu" data-model-menu data-dropdown-menu data-dropdown-open="false" aria-hidden="true" inert>
      <div class="model-selector-menu-clip" data-dropdown-clip>
        <div class="model-selector-panel" data-dropdown-inner role="group" aria-label="选择模型">
          <div class="model-selector-header">
            <strong class="model-selector-title">模型</strong>
            <button class="model-selector-close" type="button" data-model-close aria-label="关闭模型选择" title="关闭"></button>
          </div>
          <div class="model-selector-error hidden" data-model-error role="alert"></div>
          <div class="model-selector-list app-scrollbar-vertical" data-model-list></div>
          <div class="model-selector-thinking" data-model-thinking data-open="false">
            <button class="model-selector-thinking-toggle" type="button" data-thinking-toggle aria-expanded="false">
              <span class="model-selector-thinking-title">思考强度</span>
              <span class="model-selector-thinking-value" data-thinking-value></span>
              <span class="model-selector-thinking-chevron" data-thinking-chevron></span>
            </button>
            <div class="model-selector-thinking-body-wrap">
              <div class="model-selector-thinking-body">
                <div class="model-selector-slider" data-thinking-slider role="slider" tabindex="0" aria-label="思考强度" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" data-dragging="false" data-snapping="false">
                  <div class="model-selector-slider-track">
                    <div class="model-selector-slider-fill"></div>
                    <div class="model-selector-slider-ticks" data-thinking-ticks aria-hidden="true"></div>
                  </div>
                  <div class="model-selector-slider-thumb"></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const trigger = requiredElement<HTMLButtonElement>(element, "[data-model-trigger]");
  const triggerLabel = requiredElement<HTMLSpanElement>(element, "[data-model-trigger-label]");
  const triggerLevel = requiredElement<HTMLSpanElement>(element, "[data-model-trigger-level]");
  const menu = requiredElement<HTMLDivElement>(element, "[data-model-menu]");
  const closeButton = requiredElement<HTMLButtonElement>(element, "[data-model-close]");
  const error = requiredElement<HTMLDivElement>(element, "[data-model-error]");
  const list = requiredElement<HTMLDivElement>(element, "[data-model-list]");
  const thinking = requiredElement<HTMLDivElement>(element, "[data-model-thinking]");
  const thinkingToggle = requiredElement<HTMLButtonElement>(element, "[data-thinking-toggle]");
  const thinkingValue = requiredElement<HTMLSpanElement>(element, "[data-thinking-value]");
  const slider = requiredElement<HTMLDivElement>(element, "[data-thinking-slider]");
  const sliderThumb = requiredElement<HTMLDivElement>(element, ".model-selector-slider-thumb");
  const ticks = requiredElement<HTMLDivElement>(element, "[data-thinking-ticks]");

  closeButton.append(createIcon("x"));
  requiredElement(element, "[data-thinking-chevron]").append(createIcon("chevron-down"));

  let state = initialState;
  let open = false;
  let dragging = false;
  let thinkingOpen = false;
  let tickCount = -1;
  let lastProviders: ModelProvider[] | null = null;
  let lastRenderKey = "";
  const expanded = new Set<string>();

  trigger.addEventListener("click", () => {
    if (open) close();
    else openMenu();
  });
  closeButton.addEventListener("click", () => {
    close();
    trigger.focus();
  });
  thinkingToggle.addEventListener("click", () => {
    thinkingOpen = !thinkingOpen;
    drawThinkingOpen();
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
    if (!open || event.target === slider) return;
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
    if (!state.enabled) return;
    open = true;
    thinkingOpen = false;
    expanded.clear();
    if (state.selection) expanded.add(state.selection.providerId);
    draw();
    scheduleFocus();
    callbacks.onOpen();
  }

  function openSelector(): void {
    if (!open) openMenu();
  }

  function close(): void {
    if (!open) return;
    open = false;
    dragging = false;
    slider.dataset.dragging = "false";
    draw();
  }

  function itemButtons(): HTMLButtonElement[] {
    return [...list.querySelectorAll<HTMLButtonElement>("button")];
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
      const selected = buttons.find((button) => button.dataset.modelId !== undefined && button.getAttribute("aria-pressed") === "true");
      (selected ?? buttons[0])?.focus();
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
    const model = findModel(state.selection?.providerId, state.selection?.modelId);
    const levels = model?.thinkingLevels ?? [];
    const level = state.selection?.thinkingLevel ?? "";
    if (!state.selection) {
      triggerLabel.textContent = state.loading && state.providers.length === 0 ? "加载模型…" : "选择模型";
      triggerLevel.textContent = "";
      triggerLevel.hidden = true;
      trigger.title = "选择模型";
      return;
    }
    const provider = findProvider(state.selection.providerId);
    const modelName = model?.name || state.selection.modelId;
    const levelLabel = levels.length > 0 ? thinkingLevelLabel(level) : "";
    triggerLabel.textContent = modelName;
    triggerLevel.textContent = levelLabel;
    triggerLevel.hidden = levelLabel.length === 0;
    trigger.title = levelLabel.length > 0
      ? `${provider?.name ?? state.selection.providerId} / ${modelName} / ${levelLabel}`
      : `${provider?.name ?? state.selection.providerId} / ${modelName}`;
  }

  function draw(): void {
    menu.dataset.dropdownOpen = open ? "true" : "false";
    menu.toggleAttribute("inert", !open);
    menu.setAttribute("aria-hidden", open ? "false" : "true");
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    if (!open) return;

    error.textContent = state.error;
    error.classList.toggle("hidden", state.error.length === 0);
    drawList();
    drawThinking();
    drawThinkingOpen();
  }

  function drawList(): void {
    const focused = document.activeElement instanceof HTMLElement && list.contains(document.activeElement)
      ? document.activeElement
      : null;
    const focusedKey = focused?.dataset.modelId
      ?? focused?.closest<HTMLElement>(".model-selector-provider")?.dataset.providerId
      ?? "";
    list.replaceChildren();
    if (state.error.length > 0) list.append(createRetryButton());
    if (state.loading && state.providers.length === 0) {
      list.append(createMessage("正在加载模型服务…"));
      return;
    }
    if (state.providers.length === 0) {
      list.append(createMessage("还没有已配置的模型服务。"));
      const settings = document.createElement("button");
      settings.type = "button";
      settings.className = "button subtle model-selector-settings";
      settings.textContent = "打开设置";
      settings.addEventListener("click", () => {
        close();
        callbacks.onOpenSettings();
      });
      list.append(settings);
      return;
    }
    for (const provider of state.providers) list.append(createProviderSection(provider));
    if (focusedKey.length > 0) restoreListFocus(focusedKey);
  }

  /** 列表重建后把焦点放回同一行，键盘操作不会丢位置。 */
  function restoreListFocus(key: string): void {
    const escaped = CSS.escape(key);
    const model = list.querySelector<HTMLElement>(`[data-model-id="${escaped}"]`);
    if (model) {
      model.focus();
      return;
    }
    const provider = list.querySelector<HTMLElement>(`.model-selector-provider[data-provider-id="${escaped}"]`);
    provider?.querySelector<HTMLElement>(".model-selector-provider-row")?.focus();
  }

  function createProviderSection(provider: ModelProvider): HTMLElement {
    const section = document.createElement("section");
    section.className = "model-selector-provider";
    section.dataset.providerId = provider.id;
    section.dataset.expanded = expanded.has(provider.id) ? "true" : "false";
    section.dataset.current = state.selection?.providerId === provider.id ? "true" : "false";

    const row = document.createElement("button");
    row.type = "button";
    row.className = "model-selector-provider-row";
    row.setAttribute("aria-expanded", expanded.has(provider.id) ? "true" : "false");

    const chevron = document.createElement("span");
    chevron.className = "model-selector-provider-chevron";
    chevron.setAttribute("aria-hidden", "true");
    chevron.append(createIcon("chevron-right"));

    const name = document.createElement("span");
    name.className = "model-selector-provider-name";
    name.textContent = provider.name;

    const mark = document.createElement("span");
    mark.className = "model-selector-provider-mark";
    mark.setAttribute("aria-hidden", "true");
    mark.append(createIcon("check"));
    row.append(chevron, name, mark);
    row.addEventListener("click", () => toggleProvider(provider.id, section, row));

    const wrap = document.createElement("div");
    wrap.className = "model-selector-models-wrap";
    const models = document.createElement("div");
    models.className = "model-selector-models";
    if (provider.models.length === 0) {
      const empty = document.createElement("p");
      empty.className = "model-selector-empty";
      empty.textContent = "这个模型服务没有可用模型。";
      models.append(empty);
    }
    for (const model of provider.models) models.append(createModelRow(provider, model));
    wrap.append(models);
    section.append(row, wrap);
    return section;
  }

  function createModelRow(provider: ModelProvider, model: ProviderModel): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "model-selector-model";
    button.dataset.providerId = provider.id;
    button.dataset.modelId = model.id;
    button.setAttribute("aria-pressed", isSelected(provider.id, model.id) ? "true" : "false");

    const name = document.createElement("span");
    name.className = "model-selector-model-name";
    name.textContent = model.name || model.id;

    const check = document.createElement("span");
    check.className = "model-selector-model-check";
    check.setAttribute("aria-hidden", "true");
    check.append(createIcon("check"));
    button.append(name, check);
    button.addEventListener("click", () => {
      selectModel(provider, model);
    });
    return button;
  }

  function toggleProvider(providerId: string, section: HTMLElement, row: HTMLElement): void {
    const expandedNow = !expanded.has(providerId);
    if (expandedNow) expanded.add(providerId);
    else expanded.delete(providerId);
    section.dataset.expanded = expandedNow ? "true" : "false";
    row.setAttribute("aria-expanded", expandedNow ? "true" : "false");
  }

  function selectModel(provider: ModelProvider, model: ProviderModel): void {
    const levels = model.thinkingLevels;
    const current = state.selection?.thinkingLevel ?? "";
    const thinkingLevel = levels.includes(current)
      ? current
      : (levels.includes("medium") ? "medium" : levels[0] ?? "medium");
    callbacks.onSelect({ providerId: provider.id, modelId: model.id, thinkingLevel });
  }

  function drawThinking(): void {
    const model = currentModel();
    const levels = model?.thinkingLevels ?? [];
    thinking.hidden = levels.length === 0;
    if (levels.length === 0) return;

    const index = levelIndex(levels);
    const label = thinkingLevelLabel(levels[index] ?? "");
    thinkingValue.textContent = label;
    slider.setAttribute("aria-valuemin", "0");
    slider.setAttribute("aria-valuemax", String(levels.length - 1));
    slider.setAttribute("aria-valuenow", String(index));
    slider.setAttribute("aria-valuetext", label);
    drawTicks(levels.length);
    setSliderRatio(ratioForLevelIndex(index, levels.length));
  }

  function drawThinkingOpen(): void {
    thinking.dataset.open = thinkingOpen ? "true" : "false";
    thinkingToggle.setAttribute("aria-expanded", thinkingOpen ? "true" : "false");
  }

  /** 每个档位一条标志线，位置和滑块中心走同一套换算。 */
  function drawTicks(count: number): void {
    if (tickCount === count) return;
    tickCount = count;
    ticks.replaceChildren(...Array.from({ length: count }, (_, index) => {
      const tick = document.createElement("span");
      tick.style.setProperty("--tick-ratio", String(ratioForLevelIndex(index, count)));
      return tick;
    }));
  }

  function setSliderRatio(ratio: number): void {
    slider.style.setProperty("--model-ratio", String(ratio));
  }

  function sliderRatio(): number {
    return Number(slider.style.getPropertyValue("--model-ratio")) || 0;
  }

  function drawThinkingLabel(index: number): void {
    const levels = currentLevels();
    const label = thinkingLevelLabel(levels[index] ?? "");
    thinkingValue.textContent = label;
    slider.setAttribute("aria-valuenow", String(index));
    slider.setAttribute("aria-valuetext", label);
  }

  /** 落到某一档，并播放吸附动画。 */
  function snapToLevel(index: number): void {
    slider.dataset.snapping = "true";
    setSliderRatio(ratioForLevelIndex(index, currentLevels().length));
    window.setTimeout(() => {
      slider.dataset.snapping = "false";
    }, snapDuration);
  }

  function commitLevel(index: number): void {
    const levels = currentLevels();
    const level = levels[index];
    if (!level || !state.selection) return;
    drawThinkingLabel(index);
    snapToLevel(index);
    if (level === state.selection.thinkingLevel) return;
    callbacks.onSelect({
      providerId: state.selection.providerId,
      modelId: state.selection.modelId,
      thinkingLevel: level,
    });
  }

  function ratioFromPointer(clientX: number): number {
    const box = slider.getBoundingClientRect();
    const thumbWidth = sliderThumb.getBoundingClientRect().width;
    const usable = Math.max(1, box.width - thumbWidth);
    return clampRatio((clientX - box.left - thumbWidth / 2) / usable);
  }

  function moveToPointer(event: PointerEvent): void {
    const levels = currentLevels();
    const ratio = ratioFromPointer(event.clientX);
    setSliderRatio(ratio);
    drawThinkingLabel(levelIndexForRatio(ratio, levels.length));
  }

  slider.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || currentLevels().length === 0 || !state.selection) return;
    event.preventDefault();
    slider.focus();
    dragging = true;
    slider.dataset.dragging = "true";
    slider.dataset.snapping = "false";
    try {
      slider.setPointerCapture(event.pointerId);
    } catch {
      // 指针已经释放时无法捕获，继续用滑块上的监听器完成拖拽
    }
    moveToPointer(event);
  });

  slider.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    moveToPointer(event);
  });

  const endDrag = (event: PointerEvent): void => {
    if (!dragging) return;
    dragging = false;
    slider.dataset.dragging = "false";
    if (slider.hasPointerCapture(event.pointerId)) slider.releasePointerCapture(event.pointerId);
    commitLevel(levelIndexForRatio(sliderRatio(), currentLevels().length));
  };

  slider.addEventListener("pointerup", endDrag);
  slider.addEventListener("pointercancel", endDrag);

  slider.addEventListener("keydown", (event) => {
    const levels = currentLevels();
    if (levels.length === 0) return;
    const index = levelIndex(levels);
    let next: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") next = Math.min(levels.length - 1, index + 1);
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = Math.max(0, index - 1);
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = levels.length - 1;
    if (next === null) return;
    event.preventDefault();
    commitLevel(next);
  });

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

  function findProvider(providerId: string | undefined): ModelProvider | undefined {
    return state.providers.find((provider) => provider.id === providerId);
  }

  function findModel(providerId: string | undefined, modelId: string | undefined): ProviderModel | undefined {
    if (!providerId || !modelId) return undefined;
    return findProvider(providerId)?.models.find((model) => model.id === modelId);
  }

  function currentModel(): ProviderModel | null {
    return findModel(state.selection?.providerId, state.selection?.modelId) ?? null;
  }

  function currentLevels(): readonly string[] {
    return currentModel()?.thinkingLevels ?? [];
  }

  function levelIndex(levels: readonly string[]): number {
    const index = levels.indexOf(state.selection?.thinkingLevel ?? "");
    return index < 0 ? 0 : index;
  }

  function isSelected(providerId: string, modelId: string): boolean {
    return state.selection?.providerId === providerId && state.selection.modelId === modelId;
  }

  return {
    element,
    render,
    open: openSelector,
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
