import "./agent-preset-settings.css";

import { requiredElement } from "../../lib/dom";
import { errorText } from "../../lib/errors";
import { setHeadingText } from "../../lib/typography";
import type { AgentPreset, AgentPresetInput } from "../../models/preset";
import {
  buildPresetTools,
  builtinToolOptions,
  defaultNewPresetTools,
  extensionToolOptions,
  normalizePresetName,
  splitPresetTools,
  validatePresetInput,
} from "../../state/presets";
import { createIcon, createToolIcon } from "../icon/icon";

export type AgentPresetSettingsState = {
  presets: AgentPreset[];
  loading: boolean;
  error: string;
};

export type AgentPresetSettingsCallbacks = {
  onCreate(input: AgentPresetInput): Promise<void>;
  onUpdate(id: string, input: AgentPresetInput): Promise<void>;
  onDelete(preset: AgentPreset): Promise<void>;
};

export type AgentPresetSettingsView = {
  element: HTMLElement;
  render(state: AgentPresetSettingsState): void;
  resetView(): void;
  focusPrimary(): void;
};

const extensionToolIds = new Set(extensionToolOptions.map((item) => item.id));

function createToolIconElement(toolId: string, className: string): HTMLSpanElement {
  const wrapper = document.createElement("span");
  wrapper.className = className;
  wrapper.setAttribute("aria-hidden", "true");
  wrapper.append(createToolIcon(toolId));
  return wrapper;
}

export function createAgentPresetSettings(
  callbacks: AgentPresetSettingsCallbacks,
): AgentPresetSettingsView {
  const element = document.createElement("div");
  element.className = "agent-preset-settings";
  element.innerHTML = `
    <div class="agent-preset-settings-list-view" data-preset-list-view>
      <div class="agent-preset-settings-toolbar">
        <p class="agent-preset-settings-desc">为不同任务配置工具集合。预设在创建新会话时生效，创建后工具配置保持不变。Skills 需要启用“读取文件”或“Bash 命令”，带脚本的 Skill 还需要 Bash 或 PowerShell。</p>
        <button class="button primary agent-preset-settings-create" type="button" data-preset-create>
          <span class="button-icon" aria-hidden="true" data-preset-create-icon></span>
          <span>新建预设</span>
        </button>
      </div>
      <div class="agent-preset-settings-message hidden" data-preset-loading>正在加载 Agent 预设…</div>
      <div class="agent-preset-settings-error hidden" data-preset-list-error role="alert"></div>
      <div class="agent-preset-settings-items" data-preset-items></div>
    </div>

    <form class="agent-preset-settings-editor-view hidden" data-preset-editor-view novalidate>
      <div class="agent-preset-settings-editor-body">
        <h4 class="agent-preset-settings-editor-title" data-preset-editor-title>新建预设</h4>
        <label class="field agent-preset-settings-field">
          <span>预设名称</span>
          <input type="text" maxlength="80" placeholder="例如：编码助手、只读分析" autocomplete="off" data-preset-name-input />
        </label>

        <div class="agent-preset-settings-section">
          <div class="agent-preset-settings-section-head">
            <div class="agent-preset-settings-section-title-group">
              <span class="agent-preset-settings-section-title">内置工具</span>
              <span class="agent-preset-settings-section-count" data-preset-tool-count>0/8</span>
            </div>
            <div class="agent-preset-settings-section-links">
              <button class="agent-preset-settings-link" type="button" data-preset-select-all>全选</button>
              <button class="agent-preset-settings-link" type="button" data-preset-clear-all>清空</button>
            </div>
          </div>
          <div class="agent-preset-settings-tool-grid" data-preset-builtin-grid></div>
        </div>

        <div class="agent-preset-settings-section">
          <div class="agent-preset-settings-section-head">
            <span class="agent-preset-settings-section-title">扩展工具</span>
          </div>
          <div class="agent-preset-settings-switches" data-preset-extensions></div>
        </div>

        <div class="agent-preset-settings-error hidden" data-preset-form-error role="alert"></div>
      </div>

      <div class="agent-preset-settings-editor-footer">
        <button class="button subtle" type="button" data-preset-cancel>取消</button>
        <button class="button primary" type="submit" data-preset-save>保存</button>
      </div>
    </form>
  `;

  const listView = requiredElement<HTMLDivElement>(element, "[data-preset-list-view]");
  const createButton = requiredElement<HTMLButtonElement>(element, "[data-preset-create]");
  requiredElement(element, "[data-preset-create-icon]").append(createIcon("plus"));
  const loadingMessage = requiredElement<HTMLDivElement>(element, "[data-preset-loading]");
  const listError = requiredElement<HTMLDivElement>(element, "[data-preset-list-error]");
  const itemsList = requiredElement<HTMLDivElement>(element, "[data-preset-items]");

  const editorView = requiredElement<HTMLFormElement>(element, "[data-preset-editor-view]");
  const editorTitle = requiredElement<HTMLHeadingElement>(element, "[data-preset-editor-title]");
  const nameInput = requiredElement<HTMLInputElement>(element, "[data-preset-name-input]");
  const toolCount = requiredElement<HTMLSpanElement>(element, "[data-preset-tool-count]");
  const selectAllButton = requiredElement<HTMLButtonElement>(element, "[data-preset-select-all]");
  const clearAllButton = requiredElement<HTMLButtonElement>(element, "[data-preset-clear-all]");
  const builtinGrid = requiredElement<HTMLDivElement>(element, "[data-preset-builtin-grid]");
  const extensionsBox = requiredElement<HTMLDivElement>(element, "[data-preset-extensions]");
  const formError = requiredElement<HTMLDivElement>(element, "[data-preset-form-error]");
  const cancelButton = requiredElement<HTMLButtonElement>(element, "[data-preset-cancel]");
  const saveButton = requiredElement<HTMLButtonElement>(element, "[data-preset-save]");

  let state: AgentPresetSettingsState = {
    presets: [],
    loading: false,
    error: "",
  };
  let mode: "list" | "editor" = "list";
  let editingId: string | null = null;
  let saving = false;
  const selectedBuiltin = new Set<string>();
  let codemodeEnabled = false;
  let toolSearchEnabled = false;

  const builtinInputs = new Map<string, { card: HTMLLabelElement; checkbox: HTMLInputElement }>();
  for (const option of builtinToolOptions) {
    const card = document.createElement("label");
    card.className = "agent-preset-settings-tool-card";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "agent-preset-settings-tool-checkbox";
    checkbox.value = option.id;
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedBuiltin.add(option.id);
      else selectedBuiltin.delete(option.id);
      syncEditorControls();
    });

    const icon = createToolIconElement(option.id, "agent-preset-settings-tool-icon");
    const info = document.createElement("span");
    info.className = "agent-preset-settings-tool-info";
    const code = document.createElement("code");
    code.className = "agent-preset-settings-tool-id";
    code.textContent = option.id;
    const label = document.createElement("span");
    label.className = "agent-preset-settings-tool-label";
    label.textContent = option.label;
    info.append(code, label);
    card.title = option.description;
    card.append(checkbox, icon, info);
    builtinInputs.set(option.id, { card, checkbox });
    builtinGrid.append(card);
  }

  const switchButtons = new Map<string, HTMLButtonElement>();
  for (const option of extensionToolOptions) {
    const row = document.createElement("div");
    row.className = "agent-preset-settings-switch-row";

    const info = document.createElement("div");
    info.className = "agent-preset-settings-switch-info";
    const heading = document.createElement("div");
    heading.className = "agent-preset-settings-switch-heading";
    const title = document.createElement("span");
    title.className = "agent-preset-settings-switch-label";
    title.textContent = option.label;
    const code = document.createElement("code");
    code.className = "agent-preset-settings-switch-code";
    code.textContent = option.id;
    heading.append(title, code);
    const desc = document.createElement("div");
    desc.className = "agent-preset-settings-switch-desc";
    desc.textContent = option.description;
    info.append(heading, desc);

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "agent-preset-settings-switch";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-checked", "false");
    toggle.setAttribute("aria-label", `启用 ${option.id}`);
    const thumb = document.createElement("span");
    thumb.className = "agent-preset-settings-switch-thumb";
    toggle.append(thumb);
    toggle.addEventListener("click", () => {
      if (saving) return;
      if (option.id === "codemode") codemodeEnabled = !codemodeEnabled;
      if (option.id === "tool_search") toolSearchEnabled = !toolSearchEnabled;
      syncEditorControls();
    });

    switchButtons.set(option.id, toggle);
    row.append(createToolIconElement(option.id, "agent-preset-settings-tool-icon"), info, toggle);
    extensionsBox.append(row);
  }

  createButton.addEventListener("click", () => openEditor(null));
  cancelButton.addEventListener("click", () => {
    if (saving) return;
    exitEditor();
  });
  selectAllButton.addEventListener("click", () => {
    if (saving) return;
    for (const option of builtinToolOptions) selectedBuiltin.add(option.id);
    syncEditorControls();
  });
  clearAllButton.addEventListener("click", () => {
    if (saving) return;
    selectedBuiltin.clear();
    syncEditorControls();
  });
  nameInput.addEventListener("input", () => {
    showFormError("");
    updateSaveState();
  });
  editorView.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitEditor();
  });

  function openEditor(preset: AgentPreset | null): void {
    mode = "editor";
    editingId = preset?.id ?? null;
    setHeadingText(editorTitle, preset ? "编辑预设" : "新建预设");
    nameInput.value = preset?.name ?? "";
    const split = splitPresetTools(preset ? preset.tools : defaultNewPresetTools);
    selectedBuiltin.clear();
    for (const id of split.builtin) selectedBuiltin.add(id);
    codemodeEnabled = split.codemode;
    toolSearchEnabled = split.toolSearch;
    showFormError("");
    syncEditorControls();
    renderMode();
    requestAnimationFrame(() => nameInput.focus());
  }

  function exitEditor(): void {
    mode = "list";
    editingId = null;
    showFormError("");
    renderMode();
  }

  function currentFormInput(): AgentPresetInput {
    return {
      name: normalizePresetName(nameInput.value),
      tools: buildPresetTools(selectedBuiltin, {
        codemode: codemodeEnabled,
        toolSearch: toolSearchEnabled,
      }),
    };
  }

  function syncEditorControls(): void {
    for (const [id, entry] of builtinInputs) {
      const checked = selectedBuiltin.has(id);
      entry.checkbox.checked = checked;
      entry.checkbox.disabled = saving;
      entry.card.classList.toggle("checked", checked);
    }
    toolCount.textContent = `${selectedBuiltin.size}/${builtinToolOptions.length}`;

    const codemodeToggle = switchButtons.get("codemode");
    if (codemodeToggle) {
      codemodeToggle.classList.toggle("checked", codemodeEnabled);
      codemodeToggle.setAttribute("aria-checked", codemodeEnabled ? "true" : "false");
      codemodeToggle.disabled = saving;
    }
    const toolSearchToggle = switchButtons.get("tool_search");
    if (toolSearchToggle) {
      toolSearchToggle.classList.toggle("checked", toolSearchEnabled);
      toolSearchToggle.setAttribute("aria-checked", toolSearchEnabled ? "true" : "false");
      toolSearchToggle.disabled = saving;
    }

    nameInput.disabled = saving;
    selectAllButton.disabled = saving;
    clearAllButton.disabled = saving;
    cancelButton.disabled = saving;
    showFormError("");
    updateSaveState();
  }

  function updateSaveState(): void {
    const input = currentFormInput();
    saveButton.disabled = saving || input.name.length === 0 || input.tools.length === 0;
    saveButton.textContent = saving ? "保存中…" : "保存";
  }

  async function submitEditor(): Promise<void> {
    if (saving) return;
    const input = currentFormInput();
    const validationError = validatePresetInput(input, state.presets, editingId ?? undefined);
    if (validationError) {
      showFormError(validationError);
      return;
    }
    saving = true;
    syncEditorControls();
    try {
      if (editingId) {
        await callbacks.onUpdate(editingId, input);
      } else {
        await callbacks.onCreate(input);
      }
      saving = false;
      exitEditor();
    } catch (cause) {
      saving = false;
      syncEditorControls();
      showFormError(errorText(cause));
    }
  }

  function showFormError(text: string): void {
    formError.textContent = text;
    formError.classList.toggle("hidden", text.length === 0);
  }

  function renderMode(): void {
    listView.classList.toggle("hidden", mode !== "list");
    editorView.classList.toggle("hidden", mode !== "editor");
  }

  function drawList(): void {
    loadingMessage.classList.toggle("hidden", !state.loading || state.presets.length > 0);
    listError.textContent = state.error;
    listError.classList.toggle("hidden", state.error.length === 0);
    itemsList.replaceChildren();

    if (state.loading && state.presets.length === 0) return;

    if (state.presets.length === 0) {
      const empty = document.createElement("div");
      empty.className = "agent-preset-settings-empty";
      empty.textContent = "还没有 Agent 预设。点击“新建预设”创建第一个工具预设。";
      itemsList.append(empty);
      return;
    }

    for (const preset of state.presets) {
      itemsList.append(createPresetRow(preset));
    }
  }

  function createPresetRow(preset: AgentPreset): HTMLElement {
    const row = document.createElement("div");
    row.className = "agent-preset-settings-item";

    const main = document.createElement("div");
    main.className = "agent-preset-settings-item-main";
    const name = document.createElement("strong");
    name.className = "agent-preset-settings-item-name";
    name.textContent = preset.name;
    const tags = document.createElement("div");
    tags.className = "agent-preset-settings-item-tags";
    for (const tool of preset.tools) {
      const tag = document.createElement("span");
      tag.className = extensionToolIds.has(tool)
        ? "agent-preset-settings-tag extension"
        : "agent-preset-settings-tag";
      tag.append(
        createToolIconElement(tool, "agent-preset-settings-tag-icon"),
        document.createTextNode(tool),
      );
      tags.append(tag);
    }
    main.append(name, tags);

    const actions = document.createElement("div");
    actions.className = "agent-preset-settings-item-actions";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "button subtle";
    edit.textContent = "编辑";
    edit.addEventListener("click", () => openEditor(preset));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button subtle";
    remove.textContent = "删除";
    remove.addEventListener("click", () => {
      void callbacks.onDelete(preset);
    });
    actions.append(edit, remove);

    row.append(main, actions);
    return row;
  }

  function render(nextState: AgentPresetSettingsState): void {
    state = nextState;
    if (mode === "editor" && editingId && !state.presets.some((item) => item.id === editingId) && !saving) {
      exitEditor();
    }
    drawList();
  }

  renderMode();

  return {
    element,
    render,
    resetView() {
      if (saving) return;
      exitEditor();
    },
    focusPrimary() {
      if (mode === "editor") {
        nameInput.focus();
      } else {
        createButton.focus();
      }
    },
  };
}
