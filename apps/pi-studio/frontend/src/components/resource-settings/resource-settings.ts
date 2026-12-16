import "./resource-settings.css";

import { requiredElement } from "../../lib/dom";
import { createInlineError, setRegionBusy } from "../loading/loading";
import type {
  ProjectTrustInfo,
  ResourceSettings,
  ResourceSnapshot,
} from "../../models/resources";

export type ResourceSettingsState = {
  loading: boolean;
  busy: boolean;
  error: string;
  projectPath: string;
  settings: ResourceSettings;
  snapshot: ResourceSnapshot | null;
  trust: ProjectTrustInfo | null;
};

export type ResourceSettingsCallbacks = {
  onRefresh(): Promise<void>;
  onSaveSettings(settings: ResourceSettings): Promise<void>;
  onTrustChange(trusted: boolean): Promise<void>;
};

export type ResourceSettingsView = {
  element: HTMLElement;
  render(state: ResourceSettingsState): void;
  resetView(): void;
};

export function resourceSettingsState(
  settings: ResourceSettings,
  projectPath = "",
): ResourceSettingsState {
  return {
    loading: false,
    busy: false,
    error: "",
    projectPath,
    settings,
    snapshot: null,
    trust: null,
  };
}

export function createResourceSettings(
  callbacks: ResourceSettingsCallbacks,
): ResourceSettingsView {
  const element = document.createElement("div");
  element.className = "resource-settings";
  element.innerHTML = `
    <p class="resource-settings-desc">技能会在系统提示中列出名称和说明，模型按需读取 SKILL.md。含脚本的技能通过 Bash 或 PowerShell 执行。AGENTS.md 会作为项目上下文加入系统提示。</p>
    <div class="resource-settings-toolbar">
      <span class="resource-settings-path" data-resources-project></span>
      <button class="button subtle" type="button" data-resources-refresh>刷新</button>
    </div>
    <div class="settings-dialog-rows">
      <label class="settings-dialog-row resource-settings-toggle">
        <span class="settings-dialog-row-info">
          <span class="settings-dialog-row-label">启用 Skills</span>
          <span class="settings-dialog-row-desc">加载用户目录和工作区中的 SKILL.md。</span>
        </span>
        <span class="settings-dialog-row-control">
          <input type="checkbox" aria-label="启用 Skills" data-resources-skills />
        </span>
      </label>
      <label class="settings-dialog-row resource-settings-toggle">
        <span class="settings-dialog-row-info">
          <span class="settings-dialog-row-label">加载 AGENTS.md</span>
          <span class="settings-dialog-row-desc">把全局和工作区的 AGENTS.md、CLAUDE.md 加入系统提示。</span>
        </span>
        <span class="settings-dialog-row-control">
          <input type="checkbox" aria-label="加载 AGENTS.md" data-resources-agents />
        </span>
      </label>
    </div>
    <section class="resource-settings-trust" data-resources-trust hidden>
      <div>
        <div class="resource-settings-section-title">工作区资源信任</div>
        <p class="resource-settings-trust-desc" data-resources-trust-desc></p>
      </div>
      <div class="resource-settings-trust-actions">
        <button class="button primary" type="button" data-resources-trust-yes>信任并加载</button>
        <button class="button subtle" type="button" data-resources-trust-no>不加载</button>
      </div>
    </section>
    <div class="settings-dialog-message hidden" data-resources-loading>正在加载技能与文档…</div>
    <div class="settings-dialog-error" data-resources-error hidden></div>
    <section class="resource-settings-section">
      <div class="resource-settings-section-head">
        <span class="resource-settings-section-title">技能</span>
        <span class="resource-settings-count" data-resources-skill-count>0</span>
      </div>
      <div class="resource-settings-list" data-resources-skills-list></div>
    </section>
    <section class="resource-settings-section">
      <div class="resource-settings-section-head">
        <span class="resource-settings-section-title">上下文文件</span>
        <span class="resource-settings-count" data-resources-context-count>0</span>
      </div>
      <div class="resource-settings-list" data-resources-context-list></div>
    </section>
    <section class="resource-settings-section hidden" data-resources-diagnostics-section>
      <div class="resource-settings-section-head">
        <span class="resource-settings-section-title">诊断</span>
      </div>
      <div class="resource-settings-list" data-resources-diagnostics></div>
    </section>
  `;

  const refreshButton = requiredElement<HTMLButtonElement>(element, "[data-resources-refresh]");
  const projectLabel = requiredElement<HTMLSpanElement>(element, "[data-resources-project]");
  const skillsToggle = requiredElement<HTMLInputElement>(element, "[data-resources-skills]");
  const agentsToggle = requiredElement<HTMLInputElement>(element, "[data-resources-agents]");
  const trustSection = requiredElement<HTMLElement>(element, "[data-resources-trust]");
  const trustDesc = requiredElement<HTMLElement>(element, "[data-resources-trust-desc]");
  const trustYes = requiredElement<HTMLButtonElement>(element, "[data-resources-trust-yes]");
  const trustNo = requiredElement<HTMLButtonElement>(element, "[data-resources-trust-no]");
  const loading = requiredElement<HTMLDivElement>(element, "[data-resources-loading]");
  const error = requiredElement<HTMLDivElement>(element, "[data-resources-error]");
  const skillCount = requiredElement<HTMLElement>(element, "[data-resources-skill-count]");
  const skillsList = requiredElement<HTMLElement>(element, "[data-resources-skills-list]");
  const contextCount = requiredElement<HTMLElement>(element, "[data-resources-context-count]");
  const contextList = requiredElement<HTMLElement>(element, "[data-resources-context-list]");
  const diagnosticsSection = requiredElement<HTMLElement>(element, "[data-resources-diagnostics-section]");
  const diagnosticsList = requiredElement<HTMLElement>(element, "[data-resources-diagnostics]");

  let state: ResourceSettingsState = resourceSettingsState({
    version: 1,
    skillsEnabled: true,
    agentsFilesEnabled: true,
    disabledSkills: [],
    skillPaths: [],
  });
  let lastFailedSettings: ResourceSettings | null = null;
  let lastTrustAction: boolean | null = null;

  refreshButton.addEventListener("click", () => {
    void callbacks.onRefresh();
  });
  skillsToggle.addEventListener("change", () => {
    void saveSettings({ ...state.settings, skillsEnabled: skillsToggle.checked });
  });
  agentsToggle.addEventListener("change", () => {
    void saveSettings({ ...state.settings, agentsFilesEnabled: agentsToggle.checked });
  });
  trustYes.addEventListener("click", () => {
    lastTrustAction = true;
    lastFailedSettings = null;
    void callbacks.onTrustChange(true);
  });
  trustNo.addEventListener("click", () => {
    lastTrustAction = false;
    lastFailedSettings = null;
    void callbacks.onTrustChange(false);
  });

  async function saveSettings(settings: ResourceSettings): Promise<void> {
    const previous = state.settings;
    lastFailedSettings = null;
    lastTrustAction = null;
    state = { ...state, settings, busy: true, error: "" };
    renderState();
    try {
      await callbacks.onSaveSettings(settings);
    } catch (cause) {
      state = { ...state, settings: previous, busy: false, error: errorMessage(cause) };
      lastFailedSettings = settings;
      renderState();
    }
  }

  function retryTrust(): void {
    if (lastTrustAction === null) return;
    lastFailedSettings = null;
    void callbacks.onTrustChange(lastTrustAction);
  }

  function renderState(): void {
    const disabled = state.busy || state.loading;
    setRegionBusy(element, disabled);
    loading.classList.toggle("hidden", !state.loading);
    error.hidden = state.error.length === 0;
    error.replaceChildren();
    if (state.error) {
      const failedSettings = lastFailedSettings;
      const retry = failedSettings
        ? () => void saveSettings(failedSettings)
        : lastTrustAction !== null
          ? retryTrust
          : undefined;
      error.append(createInlineError({ message: state.error, onRetry: retry }));
    }
    refreshButton.disabled = disabled;
    skillsToggle.disabled = disabled;
    agentsToggle.disabled = disabled;
    trustYes.disabled = disabled;
    trustNo.disabled = disabled;
    skillsToggle.checked = state.settings.skillsEnabled;
    agentsToggle.checked = state.settings.agentsFilesEnabled;
    projectLabel.textContent = state.projectPath || "未选择工作区，仅显示全局资源";
    projectLabel.title = state.projectPath;

    const trust = state.trust;
    const showTrust = Boolean(trust?.required) && trust?.decision !== "trusted";
    trustSection.hidden = !showTrust;
    if (trust) {
      trustDesc.textContent = trust.decision === "untrusted"
        ? "该工作区的项目技能当前被标记为不信任。"
        : "该工作区包含 .agents/skills 或 .pi/skills。信任后会加载项目技能。";
    }

    const snapshot = state.snapshot;
    const skills = snapshot?.skills ?? [];
    const contextFiles = snapshot?.contextFiles ?? [];
    const diagnostics = snapshot?.diagnostics ?? [];
    skillCount.textContent = String(skills.length);
    contextCount.textContent = String(contextFiles.length);

    skillsList.replaceChildren();
    if (skills.length === 0) {
      skillsList.append(emptyRow("没有发现技能。把技能放到 ~/.pi-studio/agent/skills/ 或工作区的 .agents/skills/。"));
    } else {
      for (const skill of skills) {
        const row = document.createElement("label");
        row.className = "resource-settings-list-item";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = !state.settings.disabledSkills.includes(skill.name);
        checkbox.disabled = state.busy;
        checkbox.addEventListener("change", () => {
          const disabled = new Set(state.settings.disabledSkills);
          if (checkbox.checked) disabled.delete(skill.name);
          else disabled.add(skill.name);
          void saveSettings({ ...state.settings, disabledSkills: [...disabled] });
        });
        const main = document.createElement("span");
        main.className = "resource-settings-list-main";
        const title = document.createElement("span");
        title.className = "resource-settings-list-title";
        title.textContent = skill.name;
        const description = document.createElement("span");
        description.className = "resource-settings-list-desc";
        description.textContent = skill.description || "未提供说明";
        const meta = document.createElement("span");
        meta.className = "resource-settings-list-meta";
        meta.textContent = `${skill.disableModelInvocation ? "仅手动 · " : ""}${skill.source || skill.scope || "skill"} · ${skill.filePath}`;
        meta.title = skill.filePath;
        main.append(title, description, meta);
        row.append(checkbox, main);
        skillsList.append(row);
      }
    }

    contextList.replaceChildren();
    if (contextFiles.length === 0) {
      contextList.append(emptyRow("没有加载上下文文件。"));
    } else {
      for (const file of contextFiles) {
        const row = document.createElement("div");
        row.className = "resource-settings-list-item static";
        const main = document.createElement("span");
        main.className = "resource-settings-list-main";
        const title = document.createElement("span");
        title.className = "resource-settings-list-title";
        title.textContent = file.path;
        const meta = document.createElement("span");
        meta.className = "resource-settings-list-meta";
        meta.textContent = formatBytes(file.bytes);
        main.append(title, meta);
        row.append(main);
        contextList.append(row);
      }
    }

    diagnosticsList.replaceChildren();
    diagnosticsSection.classList.toggle("hidden", diagnostics.length === 0);
    for (const diagnostic of diagnostics) {
      const row = document.createElement("div");
      row.className = "resource-settings-diagnostic";
      row.textContent = [diagnostic.type, diagnostic.message, diagnostic.path].filter(Boolean).join(" · ");
      diagnosticsList.append(row);
    }
  }

  function render(next: ResourceSettingsState): void {
    state = next;
    if (!next.loading && !next.busy && !next.error) {
      lastFailedSettings = null;
      lastTrustAction = null;
    }
    renderState();
  }

  function resetView(): void {
    state = { ...state, error: "", busy: false };
    lastFailedSettings = null;
    lastTrustAction = null;
    renderState();
  }

  renderState();
  return {
    element,
    render,
    resetView,
  };
}

function emptyRow(text: string): HTMLElement {
  const row = document.createElement("div");
  row.className = "resource-settings-empty";
  row.textContent = text;
  return row;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}\u00A0B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}\u00A0KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}\u00A0MB`;
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
