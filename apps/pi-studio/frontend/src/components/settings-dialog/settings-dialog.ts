import "./settings-dialog.css";

import { requiredElement } from "../../lib/dom";
import { trapFocus } from "../../lib/focus-trap";
import type { FocusTrapRelease } from "../../lib/focus-trap";
import { applyBudouxToHeading, setHeadingText } from "../../lib/typography";
import type { AuthPrompt, AuthProvider } from "../../models/auth";
import type { PiSyncInfo, PiSyncOperation, PiSyncSummary } from "../../models/pi-sync";
import type { TerminalSettings } from "../../models/terminal";
import type { UpdateSettings, UpdateStatus } from "../../models/update";
import { terminalDefaultToolOptions, validateTerminalSettingsInput } from "../../state/terminal";
import { themeOptions, type ThemeMode } from "../../state/theme";
import {
  defaultToolDisplaySettings,
  type ToolDisplaySettings,
  type ToolExpansionPreference,
} from "../../state/tool-display-settings";
import { agentPresetIconName, createIcon, type IconName } from "../icon/icon";

export type SettingsTab = "appearance" | "models" | "terminal" | "presets" | "resources" | "sync" | "updates";

export type SettingsSyncState = {
  info: PiSyncInfo | null;
  loading: boolean;
  busy: PiSyncOperation | null;
  error: string;
  result: {
    operation: PiSyncOperation;
    summary: PiSyncSummary;
  } | null;
};

export type TerminalPathField = "bash" | "powershell";

export type SettingsDialogCallbacks = {
  onThemeChange(theme: ThemeMode): void;
  onToolDisplayChange?(settings: ToolDisplaySettings): void;
  onConfigure(providerId: string): void;
  onPromptSubmit(promptId: string, value: string): void;
  onCancelLogin(): void;
  onRemove(providerId: string): void;
  onImportFromPi?(): void;
  onExportToPi?(includeSessions: boolean): void;
  onTerminalSave?(settings: TerminalSettings): void;
  onTerminalBrowse?(field: TerminalPathField): void;
  onCheckForUpdates?(): void;
  onUpdateSettingsChange?(settings: UpdateSettings): void;
  onTabChange?(tab: SettingsTab): void;
  onClose?(): void;
};

export type SettingsDialogOptions = {
  agentPresetSettings?: HTMLElement;
  resourceSettings?: HTMLElement;
};

export type SettingsDialogView = {
  element: HTMLElement;
  open(tab?: SettingsTab): void;
  close(): void;
  readonly isOpen: boolean;
  setTheme(theme: ThemeMode): void;
  setToolDisplay(settings: ToolDisplaySettings): void;
  renderSync(state: SettingsSyncState): void;
  showLoading(): void;
  showProviders(providers: AuthProvider[]): void;
  showListError(text: string): void;
  showLoginWaiting(providerName: string): void;
  showPrompt(prompt: AuthPrompt): void;
  showLoginError(text: string): void;
  exitLogin(): void;
  showTerminalLoading(): void;
  showTerminalSettings(settings: TerminalSettings, options?: { preserveDirty?: boolean }): void;
  showTerminalError(text: string): void;
  setTerminalSaving(saving: boolean): void;
  setTerminalPath(field: TerminalPathField, path: string): void;
  renderUpdate(state: UpdateStatus): void;
  showUpdateError(text: string): void;
  setUpdateBusy(busy: boolean): void;
};

type LoginState = "waiting" | "prompt" | "error";

type SettingsTabMeta = {
  id: SettingsTab;
  label: string;
  icon: IconName;
  title: string;
  description: string;
};

const settingsTabs: readonly SettingsTabMeta[] = [
  {
    id: "appearance",
    label: "外观",
    icon: "palette",
    title: "外观",
    description: "配置应用主题与界面显示。",
  },
  {
    id: "models",
    label: "模型配置",
    icon: "cpu",
    title: "模型配置",
    description: "管理模型服务的 API key。",
  },
  {
    id: "terminal",
    label: "终端",
    icon: "terminal",
    title: "终端",
    description: "配置新会话的默认终端和 Bash、PowerShell 程序路径。",
  },
  {
    id: "presets",
    label: "Agent 预设",
    icon: agentPresetIconName,
    title: "Agent 预设",
    description: "管理新建会话可用的工具组合。",
  },
  {
    id: "resources",
    label: "技能与文档",
    icon: "file-text",
    title: "技能与文档",
    description: "管理 Skills、AGENTS.md 和工作区资源信任。",
  },
  {
    id: "sync",
    label: "同步",
    icon: "sync",
    title: "同步",
    description: "在本机 Pi 与 Pi Studio 配置之间复制和合并。",
  },
  {
    id: "updates",
    label: "更新",
    icon: "sparkles",
    title: "更新",
    description: "检查新版本并配置自动更新。",
  },
];

const themeIcons: Record<ThemeMode, IconName> = {
  light: "sun",
  dark: "moon",
};

export function createSettingsDialog(
  callbacks: SettingsDialogCallbacks,
  options: SettingsDialogOptions = {},
): SettingsDialogView {
  const element = document.createElement("div");
  element.id = "settings-modal";
  element.className = "modal hidden";
  element.setAttribute("aria-hidden", "true");
  element.innerHTML = `
    <div class="modal-backdrop" data-settings-backdrop></div>
    <section class="modal-card settings-dialog-card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <aside class="settings-dialog-sidebar">
        <h2 id="settings-title" class="settings-dialog-sidebar-title">设置</h2>
        <nav class="settings-dialog-nav" role="tablist" aria-orientation="vertical" aria-label="设置分类" data-settings-nav></nav>
      </aside>

      <div class="settings-dialog-main">
        <header class="settings-dialog-main-header">
          <div class="settings-dialog-main-heading">
            <h3 class="settings-dialog-section-title" data-settings-section-title></h3>
            <p class="settings-dialog-section-desc" data-settings-section-desc></p>
          </div>
          <button class="icon-button" type="button" data-settings-close aria-label="关闭"></button>
        </header>

        <div class="settings-dialog-body">
          <div class="settings-dialog-panel settings-dialog-appearance" role="tabpanel" data-settings-appearance-view>
            <div class="settings-dialog-rows">
              <div class="settings-dialog-row">
                <div class="settings-dialog-row-info">
                  <div class="settings-dialog-row-label">主题色</div>
                  <div class="settings-dialog-row-desc">在浅色与深色主题之间切换。</div>
                </div>
                <div class="settings-dialog-row-control">
                  <div class="settings-dialog-theme-switch" role="radiogroup" aria-label="主题色" data-settings-theme-group></div>
                </div>
              </div>
              <div class="settings-dialog-row">
                <div class="settings-dialog-row-info">
                  <div class="settings-dialog-row-label">成功工具结果</div>
                  <div class="settings-dialog-row-desc">设置成功工具的结果区域在默认状态下是否展开。</div>
                </div>
                <div class="settings-dialog-row-control">
                  <select class="settings-dialog-select" aria-label="成功工具结果" data-settings-tool-success></select>
                </div>
              </div>
              <div class="settings-dialog-row">
                <div class="settings-dialog-row-info">
                  <div class="settings-dialog-row-label">失败工具内容</div>
                  <div class="settings-dialog-row-desc">设置失败工具的详细内容在默认状态下是否展开。</div>
                </div>
                <div class="settings-dialog-row-control">
                  <select class="settings-dialog-select" aria-label="失败工具内容" data-settings-tool-failure></select>
                </div>
              </div>
            </div>
          </div>

          <div class="settings-dialog-panel settings-dialog-models hidden" role="tabpanel" data-settings-models-view>
            <div class="settings-dialog-list" data-settings-list-view>
              <p class="settings-dialog-desc">为 Pi 内置的模型适配器配置 API key。密钥保存在本机。已配置的模型服务会出现在会话输入区的模型选择器中。</p>
              <div class="settings-dialog-configured" data-settings-configured>还没有已配置的模型服务。</div>
              <label class="search-box settings-dialog-filter">
                <span class="search-icon" aria-hidden="true"></span>
                <input type="search" placeholder="搜索模型服务" aria-label="搜索模型服务" data-settings-filter autocomplete="off" />
              </label>
              <div class="settings-dialog-message hidden" data-settings-loading>正在加载模型服务…</div>
              <div class="settings-dialog-error hidden" data-settings-list-error role="alert"></div>
              <div class="settings-dialog-providers" data-settings-providers></div>
            </div>

            <div class="settings-dialog-login hidden" data-settings-login-view>
              <h3 class="settings-dialog-login-title" data-settings-login-title></h3>
              <div class="settings-dialog-message" data-settings-login-waiting>正在连接模型服务…</div>
              <div class="settings-dialog-prompt hidden" data-settings-prompt-area>
                <label class="field">
                  <span data-settings-prompt-message></span>
                  <input data-settings-prompt-input autocomplete="off" spellcheck="false" />
                  <select data-settings-prompt-select class="hidden"></select>
                </label>
              </div>
              <div class="settings-dialog-error hidden" data-settings-login-error role="alert"></div>
              <div class="settings-dialog-login-footer">
                <button class="button subtle" type="button" data-settings-login-cancel>取消</button>
                <button class="button primary" type="button" data-settings-login-submit>继续</button>
              </div>
            </div>
          </div>

          <div class="settings-dialog-panel settings-dialog-terminal hidden" role="tabpanel" data-settings-terminal-view>
            <div class="settings-dialog-terminal-body" data-settings-terminal-body>
              <div class="settings-dialog-rows">
                <div class="settings-dialog-row">
                  <div class="settings-dialog-row-info">
                    <div class="settings-dialog-row-label">新会话默认终端</div>
                    <div class="settings-dialog-row-desc">只影响使用内置默认工具的新会话，不改变自定义 Agent 预设。</div>
                  </div>
                  <div class="settings-dialog-row-control">
                    <select class="settings-dialog-select" aria-label="新会话默认终端" data-settings-terminal-tool></select>
                  </div>
                </div>
              </div>

              <div class="settings-dialog-terminal-fields">
                <div class="settings-dialog-terminal-field">
                  <div class="settings-dialog-terminal-field-info">
                    <div class="settings-dialog-row-label">PowerShell 路径</div>
                    <div class="settings-dialog-row-desc">自定义 PowerShell 程序的绝对路径。留空时自动检测。</div>
                  </div>
                  <div class="settings-dialog-terminal-input-row">
                    <input class="settings-dialog-terminal-input" type="text" placeholder="自动检测" autocomplete="off" spellcheck="false" aria-label="PowerShell 路径" data-settings-terminal-powershell />
                    <button class="button subtle" type="button" aria-label="浏览 PowerShell 路径" data-settings-terminal-powershell-browse>浏览</button>
                    <button class="button subtle" type="button" aria-label="清除 PowerShell 路径" data-settings-terminal-powershell-clear>清除</button>
                  </div>
                </div>
                <div class="settings-dialog-terminal-field">
                  <div class="settings-dialog-terminal-field-info">
                    <div class="settings-dialog-row-label">Bash 路径</div>
                    <div class="settings-dialog-row-desc">自定义 Bash 程序的绝对路径。留空时自动检测。</div>
                  </div>
                  <div class="settings-dialog-terminal-input-row">
                    <input class="settings-dialog-terminal-input" type="text" placeholder="自动检测" autocomplete="off" spellcheck="false" aria-label="Bash 路径" data-settings-terminal-bash />
                    <button class="button subtle" type="button" aria-label="浏览 Bash 路径" data-settings-terminal-bash-browse>浏览</button>
                    <button class="button subtle" type="button" aria-label="清除 Bash 路径" data-settings-terminal-bash-clear>清除</button>
                  </div>
                </div>
              </div>

              <div class="settings-dialog-error hidden" data-settings-terminal-error role="alert"></div>
            </div>
            <div class="settings-dialog-message hidden" data-settings-terminal-loading>正在加载终端设置…</div>
            <div class="settings-dialog-terminal-footer" data-settings-terminal-footer>
              <button class="button primary" type="button" data-settings-terminal-save>保存</button>
            </div>
          </div>

          <div class="settings-dialog-panel settings-dialog-presets hidden" role="tabpanel" data-settings-presets-view></div>

          <div class="settings-dialog-panel settings-dialog-resources hidden" role="tabpanel" data-settings-resources-view></div>

          <div class="settings-dialog-panel settings-dialog-sync hidden" role="tabpanel" data-settings-sync-view>
            <p class="settings-dialog-desc settings-dialog-sync-intro">同步只在本机复制并合并配置。目标目录独有的配置不会删除。凭证不会离开本机。</p>

            <section class="settings-dialog-sync-location" aria-label="同步目录">
              <div class="settings-dialog-sync-path-row">
                <span class="settings-dialog-sync-path-label">Pi 配置目录</span>
                <code class="settings-dialog-sync-path-value" data-settings-sync-pi-dir></code>
              </div>
              <div class="settings-dialog-sync-path-row">
                <span class="settings-dialog-sync-path-label">Studio 配置目录</span>
                <code class="settings-dialog-sync-path-value" data-settings-sync-studio-dir></code>
              </div>
              <div class="settings-dialog-sync-detection" data-settings-sync-detection>尚未检查 Pi 配置。</div>
            </section>

            <div class="settings-dialog-sync-cards">
              <section class="settings-dialog-sync-card">
                <div class="settings-dialog-sync-card-main">
                  <h4 class="settings-dialog-sync-card-title">从 Pi 导入</h4>
                  <p class="settings-dialog-sync-card-desc">把 Pi 的配置合并到 Pi Studio。键相同时使用 Pi 的值。</p>
                </div>
                <div class="settings-dialog-sync-card-actions">
                  <button class="button primary" type="button" data-settings-sync-import>开始导入</button>
                </div>
              </section>

              <section class="settings-dialog-sync-card">
                <div class="settings-dialog-sync-card-main">
                  <h4 class="settings-dialog-sync-card-title">同步到 Pi</h4>
                  <p class="settings-dialog-sync-card-desc">把 Pi Studio 的配置合并到 Pi。键相同时使用 Pi Studio 的值。</p>
                </div>
                <div class="settings-dialog-sync-card-actions settings-dialog-sync-export-actions">
                  <label class="settings-dialog-sync-checkbox-label">
                    <input class="settings-dialog-sync-checkbox" type="checkbox" data-settings-sync-include-sessions />
                    <span>包含会话记录</span>
                  </label>
                  <button class="button primary" type="button" data-settings-sync-export>开始同步</button>
                </div>
              </section>
            </div>

            <div class="settings-dialog-sync-busy" data-settings-sync-busy aria-live="polite" hidden></div>
            <section class="settings-dialog-sync-result" data-settings-sync-result aria-live="polite" hidden>
              <div class="settings-dialog-sync-result-title" data-settings-sync-result-title></div>
              <div class="settings-dialog-sync-result-summary" data-settings-sync-result-summary></div>
              <div class="settings-dialog-sync-backup" data-settings-sync-backup hidden>
                <span>备份目录</span>
                <code data-settings-sync-backup-path></code>
              </div>
            </section>
            <div class="settings-dialog-error settings-dialog-sync-error" data-settings-sync-error role="alert" hidden></div>
          </div>

          <div class="settings-dialog-panel settings-dialog-updates hidden" role="tabpanel" data-settings-updates-view>
            <section class="settings-dialog-update-hero" aria-label="更新状态">
              <div class="settings-dialog-update-hero-copy">
                <div class="settings-dialog-update-version">Pi Studio <span data-settings-update-current>…</span></div>
                <p class="settings-dialog-update-status" data-settings-update-status aria-live="polite">正在读取更新状态…</p>
                <p class="settings-dialog-update-last" data-settings-update-last></p>
              </div>
              <button class="button primary settings-dialog-update-check" type="button" data-settings-update-check>检查更新</button>
            </section>

            <div class="settings-dialog-rows settings-dialog-update-options">
              <label class="settings-dialog-row settings-dialog-update-toggle">
                <span class="settings-dialog-row-info">
                  <span class="settings-dialog-row-label">自动检查更新</span>
                  <span class="settings-dialog-row-desc">启动后检查一次，之后每天在后台检查新版本。</span>
                </span>
                <span class="settings-dialog-row-control">
                  <input type="checkbox" aria-label="自动检查更新" data-settings-update-auto-check />
                </span>
              </label>
              <label class="settings-dialog-row settings-dialog-update-toggle">
                <span class="settings-dialog-row-info">
                  <span class="settings-dialog-row-label">自动下载并安装</span>
                  <span class="settings-dialog-row-desc">后台发现新版本时直接下载，安装会在下次启动应用时生效。</span>
                </span>
                <span class="settings-dialog-row-control">
                  <input type="checkbox" aria-label="自动下载并安装" data-settings-update-auto-download />
                </span>
              </label>
              <label class="settings-dialog-row settings-dialog-update-toggle">
                <span class="settings-dialog-row-info">
                  <span class="settings-dialog-row-label">接收测试版</span>
                  <span class="settings-dialog-row-desc">接收带 beta 等后缀的预发布版本。关闭后不会降级。</span>
                </span>
                <span class="settings-dialog-row-control">
                  <input type="checkbox" aria-label="接收测试版" data-settings-update-prereleases />
                </span>
              </label>
            </div>

            <div class="settings-dialog-error hidden" data-settings-update-error role="alert"></div>
            <p class="settings-dialog-update-note" data-settings-update-note>更新由 MyGo 签名校验。下载完成后，重启应用即可使用新版本。</p>
          </div>
        </div>
      </div>
    </section>
  `;

  const backdrop = requiredElement<HTMLDivElement>(element, "[data-settings-backdrop]");
  const dialogCard = requiredElement<HTMLElement>(element, ".settings-dialog-card");
  const nav = requiredElement<HTMLElement>(element, "[data-settings-nav]");
  const sectionTitle = requiredElement<HTMLHeadingElement>(element, "[data-settings-section-title]");
  const sectionDesc = requiredElement<HTMLParagraphElement>(element, "[data-settings-section-desc]");
  const closeButton = requiredElement<HTMLButtonElement>(element, "[data-settings-close]");
  closeButton.append(createIcon("x"));
  requiredElement(element, ".search-icon").append(createIcon("search"));
  const appearanceView = requiredElement<HTMLDivElement>(element, "[data-settings-appearance-view]");
  const modelsView = requiredElement<HTMLDivElement>(element, "[data-settings-models-view]");
  const presetsView = requiredElement<HTMLDivElement>(element, "[data-settings-presets-view]");
  if (options.agentPresetSettings) presetsView.append(options.agentPresetSettings);
  const resourcesView = requiredElement<HTMLDivElement>(element, "[data-settings-resources-view]");
  if (options.resourceSettings) resourcesView.append(options.resourceSettings);
  const syncView = requiredElement<HTMLDivElement>(element, "[data-settings-sync-view]");
  const syncPiDir = requiredElement<HTMLElement>(element, "[data-settings-sync-pi-dir]");
  const syncStudioDir = requiredElement<HTMLElement>(element, "[data-settings-sync-studio-dir]");
  const syncDetection = requiredElement<HTMLDivElement>(element, "[data-settings-sync-detection]");
  const syncImportButton = requiredElement<HTMLButtonElement>(element, "[data-settings-sync-import]");
  const syncExportButton = requiredElement<HTMLButtonElement>(element, "[data-settings-sync-export]");
  const syncIncludeSessions = requiredElement<HTMLInputElement>(element, "[data-settings-sync-include-sessions]");
  const syncBusy = requiredElement<HTMLDivElement>(element, "[data-settings-sync-busy]");
  const syncResult = requiredElement<HTMLElement>(element, "[data-settings-sync-result]");
  const syncResultTitle = requiredElement<HTMLDivElement>(element, "[data-settings-sync-result-title]");
  const syncResultSummary = requiredElement<HTMLDivElement>(element, "[data-settings-sync-result-summary]");
  const syncBackup = requiredElement<HTMLDivElement>(element, "[data-settings-sync-backup]");
  const syncBackupPath = requiredElement<HTMLElement>(element, "[data-settings-sync-backup-path]");
  const syncError = requiredElement<HTMLDivElement>(element, "[data-settings-sync-error]");
  const updatesView = requiredElement<HTMLDivElement>(element, "[data-settings-updates-view]");
  const updateCurrent = requiredElement<HTMLElement>(element, "[data-settings-update-current]");
  const updateStatus = requiredElement<HTMLParagraphElement>(element, "[data-settings-update-status]");
  const updateLast = requiredElement<HTMLParagraphElement>(element, "[data-settings-update-last]");
  const updateCheck = requiredElement<HTMLButtonElement>(element, "[data-settings-update-check]");
  const updateAutoCheck = requiredElement<HTMLInputElement>(element, "[data-settings-update-auto-check]");
  const updateAutoDownload = requiredElement<HTMLInputElement>(element, "[data-settings-update-auto-download]");
  const updatePrereleases = requiredElement<HTMLInputElement>(element, "[data-settings-update-prereleases]");
  const updateError = requiredElement<HTMLDivElement>(element, "[data-settings-update-error]");
  const updateNote = requiredElement<HTMLParagraphElement>(element, "[data-settings-update-note]");
  const themeGroup = requiredElement<HTMLDivElement>(element, "[data-settings-theme-group]");
  const toolSuccessSelect = requiredElement<HTMLSelectElement>(element, "[data-settings-tool-success]");
  const toolFailureSelect = requiredElement<HTMLSelectElement>(element, "[data-settings-tool-failure]");
  const listView = requiredElement<HTMLDivElement>(element, "[data-settings-list-view]");
  const loginView = requiredElement<HTMLDivElement>(element, "[data-settings-login-view]");
  const filterInput = requiredElement<HTMLInputElement>(element, "[data-settings-filter]");
  const configuredSummary = requiredElement<HTMLDivElement>(element, "[data-settings-configured]");
  const loading = requiredElement<HTMLDivElement>(element, "[data-settings-loading]");
  const listError = requiredElement<HTMLDivElement>(element, "[data-settings-list-error]");
  const providersList = requiredElement<HTMLDivElement>(element, "[data-settings-providers]");
  const loginTitle = requiredElement<HTMLHeadingElement>(element, "[data-settings-login-title]");
  const loginWaiting = requiredElement<HTMLDivElement>(element, "[data-settings-login-waiting]");
  const promptArea = requiredElement<HTMLDivElement>(element, "[data-settings-prompt-area]");
  const promptMessage = requiredElement<HTMLSpanElement>(element, "[data-settings-prompt-message]");
  const promptInput = requiredElement<HTMLInputElement>(element, "[data-settings-prompt-input]");
  const promptSelect = requiredElement<HTMLSelectElement>(element, "[data-settings-prompt-select]");
  const loginError = requiredElement<HTMLDivElement>(element, "[data-settings-login-error]");
  const loginCancel = requiredElement<HTMLButtonElement>(element, "[data-settings-login-cancel]");
  const loginSubmit = requiredElement<HTMLButtonElement>(element, "[data-settings-login-submit]");
  const terminalView = requiredElement<HTMLDivElement>(element, "[data-settings-terminal-view]");
  const terminalBody = requiredElement<HTMLDivElement>(element, "[data-settings-terminal-body]");
  const terminalToolSelect = requiredElement<HTMLSelectElement>(element, "[data-settings-terminal-tool]");
  const terminalPowerShellInput = requiredElement<HTMLInputElement>(element, "[data-settings-terminal-powershell]");
  const terminalPowerShellBrowse = requiredElement<HTMLButtonElement>(element, "[data-settings-terminal-powershell-browse]");
  const terminalPowerShellClear = requiredElement<HTMLButtonElement>(element, "[data-settings-terminal-powershell-clear]");
  const terminalBashInput = requiredElement<HTMLInputElement>(element, "[data-settings-terminal-bash]");
  const terminalBashBrowse = requiredElement<HTMLButtonElement>(element, "[data-settings-terminal-bash-browse]");
  const terminalBashClear = requiredElement<HTMLButtonElement>(element, "[data-settings-terminal-bash-clear]");
  const terminalLoading = requiredElement<HTMLDivElement>(element, "[data-settings-terminal-loading]");
  const terminalError = requiredElement<HTMLDivElement>(element, "[data-settings-terminal-error]");
  const terminalFooter = requiredElement<HTMLDivElement>(element, "[data-settings-terminal-footer]");
  const terminalSave = requiredElement<HTMLButtonElement>(element, "[data-settings-terminal-save]");

  const tabButtons = new Map<SettingsTab, HTMLButtonElement>();
  for (const tab of settingsTabs) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "settings-dialog-nav-item";
    button.setAttribute("role", "tab");
    button.dataset.settingsTab = tab.id;
    const icon = document.createElement("span");
    icon.className = "settings-dialog-nav-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.append(createIcon(tab.icon));
    const label = document.createElement("span");
    label.textContent = tab.label;
    button.append(icon, label);
    button.addEventListener("click", () => selectTab(tab.id));
    button.addEventListener("keydown", (event) => handleTabKeydown(event, tab.id));
    tabButtons.set(tab.id, button);
    nav.append(button);
  }

  const themeButtons = new Map<ThemeMode, HTMLButtonElement>();
  for (const option of themeOptions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "settings-dialog-theme-option";
    button.setAttribute("role", "radio");
    button.dataset.settingsTheme = option.value;
    const icon = document.createElement("span");
    icon.className = "settings-dialog-theme-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.append(createIcon(themeIcons[option.value]));
    const label = document.createElement("span");
    label.textContent = option.label;
    button.append(icon, label);
    button.addEventListener("click", () => chooseTheme(option.value));
    button.addEventListener("keydown", (event) => handleThemeKeydown(event, option.value));
    themeButtons.set(option.value, button);
    themeGroup.append(button);
  }

  for (const select of [toolSuccessSelect, toolFailureSelect]) {
    for (const [value, label] of [["collapsed", "默认折叠"], ["expanded", "默认展开"]] as const) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.addEventListener("change", () => {
      currentToolDisplay = {
        successExpansion: toolSuccessSelect.value as ToolExpansionPreference,
        failureExpansion: toolFailureSelect.value as ToolExpansionPreference,
      };
      callbacks.onToolDisplayChange?.(currentToolDisplay);
    });
  }

  for (const option of terminalDefaultToolOptions) {
    const item = document.createElement("option");
    item.value = option.value;
    item.textContent = option.label;
    terminalToolSelect.append(item);
  }

  let open = false;
  let activeTab: SettingsTab = "appearance";
  let currentTheme: ThemeMode = "dark";
  let currentToolDisplay: ToolDisplaySettings = defaultToolDisplaySettings;
  let releaseFocusTrap: FocusTrapRelease | null = null;
  let providers: AuthProvider[] = [];
  let inLoginView = false;
  let loginState: LoginState = "waiting";
  let currentPrompt: AuthPrompt | null = null;
  let terminalState: "loading" | "ready" | "saving" = "loading";
  let terminalDirty = false;
  let updateState: UpdateStatus | null = null;
  let updateBusy = false;

  function terminalFormInput(): TerminalSettings {
    const tool = terminalToolSelect.value;
    return {
      defaultTool: tool === "bash" || tool === "powershell" ? tool : "none",
      bashPath: terminalBashInput.value.trim(),
      powerShellPath: terminalPowerShellInput.value.trim(),
    };
  }

  function showTerminalErrorText(text: string): void {
    terminalError.textContent = text;
    terminalError.classList.toggle("hidden", text.length === 0);
  }

  function syncTerminalControls(): void {
    const loading = terminalState === "loading";
    const disabled = terminalState !== "ready";
    terminalLoading.classList.toggle("hidden", !loading);
    terminalBody.classList.toggle("hidden", loading);
    terminalFooter.classList.toggle("hidden", loading);
    terminalToolSelect.disabled = disabled;
    terminalPowerShellInput.disabled = disabled;
    terminalPowerShellBrowse.disabled = disabled;
    terminalPowerShellClear.disabled = disabled;
    terminalBashInput.disabled = disabled;
    terminalBashBrowse.disabled = disabled;
    terminalBashClear.disabled = disabled;
    terminalSave.disabled = disabled;
    terminalSave.textContent = terminalState === "saving" ? "保存中…" : "保存";
  }

  function submitTerminalSettings(): void {
    if (terminalState !== "ready") return;
    const input = terminalFormInput();
    const validationError = validateTerminalSettingsInput(input);
    if (validationError) {
      showTerminalErrorText(validationError);
      return;
    }
    showTerminalErrorText("");
    callbacks.onTerminalSave?.(input);
  }

  terminalSave.addEventListener("click", submitTerminalSettings);
  for (const input of [terminalPowerShellInput, terminalBashInput]) {
    input.addEventListener("input", () => {
      terminalDirty = true;
      showTerminalErrorText("");
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submitTerminalSettings();
      }
    });
  }
  terminalToolSelect.addEventListener("change", () => {
    terminalDirty = true;
    showTerminalErrorText("");
  });
  terminalPowerShellBrowse.addEventListener("click", () => callbacks.onTerminalBrowse?.("powershell"));
  terminalBashBrowse.addEventListener("click", () => callbacks.onTerminalBrowse?.("bash"));
  terminalPowerShellClear.addEventListener("click", () => {
    if (terminalState !== "ready") return;
    terminalPowerShellInput.value = "";
    terminalDirty = true;
    showTerminalErrorText("");
    terminalPowerShellInput.focus();
  });
  terminalBashClear.addEventListener("click", () => {
    if (terminalState !== "ready") return;
    terminalBashInput.value = "";
    terminalDirty = true;
    showTerminalErrorText("");
    terminalBashInput.focus();
  });

  closeButton.addEventListener("click", close);
  backdrop.addEventListener("click", close);
  filterInput.addEventListener("input", drawProviders);
  loginCancel.addEventListener("click", cancelOrBack);
  loginSubmit.addEventListener("click", submitPrompt);
  syncImportButton.addEventListener("click", () => callbacks.onImportFromPi?.());
  syncExportButton.addEventListener("click", () => callbacks.onExportToPi?.(syncIncludeSessions.checked));
  updateCheck.addEventListener("click", () => callbacks.onCheckForUpdates?.());
  for (const input of [updateAutoCheck, updateAutoDownload, updatePrereleases]) {
    input.addEventListener("change", () => {
      callbacks.onUpdateSettingsChange?.({
        automaticChecks: updateAutoCheck.checked,
        automaticDownloads: updateAutoDownload.checked,
        prereleases: updatePrereleases.checked,
      });
    });
  }
  promptInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submitPrompt();
    }
  });
  promptInput.addEventListener("input", updateSubmitState);

  renderTabs();
  renderThemeOptions();
  syncTerminalControls();
  for (const heading of element.querySelectorAll<HTMLElement>(
    ".settings-dialog-sidebar-title, .settings-dialog-sync-card-title",
  )) {
    applyBudouxToHeading(heading);
  }

  function handleTabKeydown(event: KeyboardEvent, current: SettingsTab): void {
    const index = settingsTabs.findIndex((item) => item.id === current);
    if (index === -1) return;
    let nextIndex = -1;
    if (event.key === "ArrowDown") nextIndex = (index + 1) % settingsTabs.length;
    if (event.key === "ArrowUp") nextIndex = (index - 1 + settingsTabs.length) % settingsTabs.length;
    const nextTab = settingsTabs[nextIndex]?.id;
    if (!nextTab) return;
    event.preventDefault();
    selectTab(nextTab);
    tabButtons.get(nextTab)?.focus();
  }

  function handleThemeKeydown(event: KeyboardEvent, current: ThemeMode): void {
    const index = themeOptions.findIndex((item) => item.value === current);
    if (index === -1) return;
    let nextIndex = -1;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % themeOptions.length;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + themeOptions.length) % themeOptions.length;
    }
    const nextTheme = themeOptions[nextIndex]?.value;
    if (!nextTheme) return;
    event.preventDefault();
    chooseTheme(nextTheme);
    themeButtons.get(nextTheme)?.focus();
  }

  function chooseTheme(theme: ThemeMode): void {
    if (currentTheme === theme) return;
    currentTheme = theme;
    renderThemeOptions();
    callbacks.onThemeChange(theme);
  }

  function setTheme(theme: ThemeMode): void {
    currentTheme = theme;
    renderThemeOptions();
  }

  function renderThemeOptions(): void {
    for (const [value, button] of themeButtons) {
      const selected = value === currentTheme;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-checked", selected ? "true" : "false");
      button.tabIndex = selected ? 0 : -1;
    }
  }

  function selectTab(tab: SettingsTab): void {
    if (activeTab === tab) return;
    if (activeTab === "models" && inLoginView) {
      const cancelNeeded = loginState !== "error";
      exitLogin();
      if (cancelNeeded) callbacks.onCancelLogin();
    }
    activeTab = tab;
    renderTabs();
    callbacks.onTabChange?.(tab);
  }

  function renderTabs(): void {
    const meta = settingsTabs.find((item) => item.id === activeTab) ?? settingsTabs[0];
    if (meta) {
      setHeadingText(sectionTitle, meta.title);
      sectionDesc.textContent = meta.description;
    }
    for (const [id, button] of tabButtons) {
      const selected = id === activeTab;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-selected", selected ? "true" : "false");
      button.tabIndex = selected ? 0 : -1;
    }
    appearanceView.classList.toggle("hidden", activeTab !== "appearance");
    modelsView.classList.toggle("hidden", activeTab !== "models");
    terminalView.classList.toggle("hidden", activeTab !== "terminal");
    presetsView.classList.toggle("hidden", activeTab !== "presets");
    resourcesView.classList.toggle("hidden", activeTab !== "resources");
    syncView.classList.toggle("hidden", activeTab !== "sync");
    updatesView.classList.toggle("hidden", activeTab !== "updates");
  }

  function cancelOrBack(): void {
    if (loginState === "error") {
      exitLogin();
      return;
    }
    exitLogin();
    callbacks.onCancelLogin();
  }

  function submitPrompt(): void {
    if (!currentPrompt || loginState !== "prompt") return;
    const value = readPromptValue().trim();
    if (!value) return;
    const promptId = currentPrompt.promptId;
    currentPrompt = null;
    setLoginState("waiting");
    callbacks.onPromptSubmit(promptId, value);
  }

  function readPromptValue(): string {
    if (!promptSelect.classList.contains("hidden")) {
      return promptSelect.value;
    }
    return promptInput.value;
  }

  function setLoginState(state: LoginState): void {
    loginState = state;
    loginWaiting.classList.toggle("hidden", state !== "waiting");
    promptArea.classList.toggle("hidden", state !== "prompt");
    loginSubmit.classList.toggle("hidden", state === "error");
    loginCancel.textContent = state === "error" ? "返回" : "取消";
    if (state !== "error") showLoginErrorText("");
  }

  function updateSubmitState(): void {
    loginSubmit.disabled = loginState === "prompt" && readPromptValue().trim().length === 0;
  }

  function drawProviders(): void {
    providersList.replaceChildren();
    const configuredProviders = providers.filter((provider) => Boolean(provider.credentialType));
    configuredSummary.textContent = configuredProviders.length === 0
      ? "还没有已配置的模型服务。"
      : `已配置 ${configuredProviders.length}\u00A0个：${configuredProviders.map((provider) => provider.name).join("、")}`;
    const query = filterInput.value.trim().toLowerCase();
    const matched = providers.filter((provider) => {
      if (!query) return true;
      return provider.name.toLowerCase().includes(query) || provider.id.toLowerCase().includes(query);
    });
    if (matched.length === 0) {
      const empty = document.createElement("div");
      empty.className = "settings-dialog-message";
      empty.textContent = providers.length === 0 ? "没有可配置的模型服务。" : "没有匹配的模型服务。";
      providersList.append(empty);
      return;
    }
    for (const provider of matched) {
      providersList.append(createProviderRow(provider));
    }
  }

  function createProviderRow(provider: AuthProvider): HTMLElement {
    const row = document.createElement("div");
    row.className = "settings-dialog-provider";

    const main = document.createElement("div");
    main.className = "settings-dialog-provider-main";
    const name = document.createElement("strong");
    name.className = "settings-dialog-provider-name";
    name.textContent = provider.name;
    const status = document.createElement("span");
    const configured = Boolean(provider.credentialType);
    status.className = configured
      ? "settings-dialog-provider-status configured"
      : "settings-dialog-provider-status";
    status.textContent = configured ? "已配置" : "未配置";
    main.append(name, status);

    const actions = document.createElement("div");
    actions.className = "settings-dialog-provider-actions";
    const configure = document.createElement("button");
    configure.className = "button subtle settings-dialog-configure";
    configure.type = "button";
    configure.textContent = configured ? "重新配置" : "配置";
    configure.addEventListener("click", () => callbacks.onConfigure(provider.id));
    actions.append(configure);
    if (configured) {
      const remove = document.createElement("button");
      remove.className = "button subtle settings-dialog-remove";
      remove.type = "button";
      remove.textContent = "移除";
      remove.addEventListener("click", () => callbacks.onRemove(provider.id));
      actions.append(remove);
    }

    row.append(main, actions);
    return row;
  }

  function showLoginErrorText(text: string): void {
    loginError.textContent = text;
    loginError.classList.toggle("hidden", text.length === 0);
  }

  function showListError(text: string): void {
    loading.classList.add("hidden");
    listError.textContent = text;
    listError.classList.toggle("hidden", text.length === 0);
  }

  function formatUpdateDate(raw: string): string {
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return raw;
    return date.toLocaleString();
  }

  function drawUpdate(): void {
    updateCheck.disabled = updateBusy;
    updateCheck.textContent = updateBusy ? "检查中…" : "检查更新";
    const state = updateState;
    if (!state) {
      updateAutoCheck.disabled = true;
      updateAutoDownload.disabled = true;
      updatePrereleases.disabled = true;
      return;
    }

    updateCurrent.textContent = state.currentVersion ? `v${state.currentVersion}` : "";
    updateAutoCheck.checked = state.automaticChecks;
    updateAutoDownload.checked = state.automaticDownloads;
    updatePrereleases.checked = state.prereleases;
    updateAutoCheck.disabled = !state.enabled || updateBusy;
    updateAutoDownload.disabled = !state.enabled || updateBusy;
    updatePrereleases.disabled = !state.enabled || updateBusy;

    if (!state.enabled) {
      updateStatus.textContent = "当前构建不支持自动更新。";
      updateNote.textContent = "开发构建、便携版本或由包管理器安装的版本不能替换自身。请使用安装版，并确认安装目录可写。";
    } else if (state.availableVersion) {
      updateStatus.textContent = `发现新版本 v${state.availableVersion}。`;
      updateNote.textContent = "打开更新窗口可以查看发布说明并安装。下载完成后，重启应用即可使用新版本。";
    } else if (state.lastCheck) {
      updateStatus.textContent = "暂时没有可用的新版本。";
      updateNote.textContent = "更新由 MyGo 签名校验。下载完成后，重启应用即可使用新版本。";
    } else {
      updateStatus.textContent = "尚未检查更新。";
      updateNote.textContent = "更新由 MyGo 签名校验。下载完成后，重启应用即可使用新版本。";
    }
    updateLast.textContent = state.lastCheck ? `上次检查：${formatUpdateDate(state.lastCheck)}` : "";
  }

  function renderSync(state: SettingsSyncState): void {
    const busy = state.busy !== null;
    syncPiDir.textContent = state.info?.piAgentDir ?? (state.loading ? "正在读取…" : "");
    syncStudioDir.textContent = state.info?.studioAgentDir ?? (state.loading ? "正在读取…" : "");
    if (state.loading) {
      syncDetection.textContent = "正在检查 Pi 配置…";
      syncDetection.dataset.status = "loading";
    } else if (state.info?.piExists) {
      syncDetection.textContent = "已检测到 Pi 配置。";
      syncDetection.dataset.status = "present";
    } else if (state.info) {
      syncDetection.textContent = "未检测到 Pi 配置。";
      syncDetection.dataset.status = "missing";
    } else {
      syncDetection.textContent = "尚未检查 Pi 配置。";
      syncDetection.dataset.status = "unknown";
    }

    syncImportButton.disabled = busy || state.loading || !state.info?.piExists;
    syncExportButton.disabled = busy;
    syncIncludeSessions.disabled = busy;
    syncImportButton.textContent = state.busy === "import" ? "正在导入…" : "开始导入";
    syncExportButton.textContent = state.busy === "export" ? "正在同步…" : "开始同步";
    syncBusy.hidden = !busy;
    syncBusy.textContent = state.busy === "import" ? "正在从 Pi 导入…" : "正在同步到 Pi…";

    if (state.result) {
      syncResult.hidden = false;
      syncResultTitle.textContent = state.result.operation === "import" ? "导入完成" : "同步完成";
      syncResultSummary.textContent = formatPiSyncSummary(state.result.summary);
      const backupDir = state.result.summary.backupDir ?? "";
      syncBackup.hidden = backupDir.length === 0;
      syncBackupPath.textContent = backupDir;
    } else {
      syncResult.hidden = true;
      syncResultTitle.textContent = "";
      syncResultSummary.textContent = "";
      syncBackup.hidden = true;
      syncBackupPath.textContent = "";
    }

    const errorLines: string[] = [];
    if (state.error) errorLines.push(state.error);
    for (const item of state.result?.summary.errors ?? []) {
      if (item.trim()) errorLines.push(item);
    }
    syncError.textContent = errorLines.join("\n");
    syncError.hidden = errorLines.length === 0;
  }

  function render(): void {
    element.classList.toggle("hidden", !open);
    element.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function renderViews(): void {
    listView.classList.toggle("hidden", inLoginView);
    loginView.classList.toggle("hidden", !inLoginView);
  }

  function close(): void {
    if (!open) return;
    const cancelNeeded = inLoginView && loginState !== "error";
    if (inLoginView) exitLogin();
    if (cancelNeeded) callbacks.onCancelLogin();
    open = false;
    releaseFocusTrap?.();
    releaseFocusTrap = null;
    render();
    callbacks.onClose?.();
  }

  function exitLogin(): void {
    inLoginView = false;
    currentPrompt = null;
    showLoginErrorText("");
    renderViews();
  }

  return {
    element,
    open(tab: SettingsTab = "appearance") {
      const wasOpen = open;
      open = true;
      syncIncludeSessions.checked = false;
      selectTab(tab);
      showListError("");
      render();
      if (wasOpen) return;
      releaseFocusTrap = trapFocus(dialogCard);
      requestAnimationFrame(() => {
        if (!open) return;
        if (activeTab === "models") {
          filterInput.focus();
        } else if (activeTab === "appearance") {
          themeButtons.get(currentTheme)?.focus();
        } else if (activeTab === "terminal") {
          terminalToolSelect.focus();
        } else if (activeTab === "sync") {
          (syncImportButton.disabled ? syncExportButton : syncImportButton).focus();
        } else if (activeTab === "updates") {
          updateCheck.focus();
        } else {
          presetsView.querySelector<HTMLElement>("button, input")?.focus();
        }
      });
    },
    close,
    get isOpen() {
      return open;
    },
    setTheme,
    renderSync,
    renderUpdate(state: UpdateStatus) {
      updateState = state;
      updateError.classList.add("hidden");
      updateError.textContent = "";
      drawUpdate();
    },
    showUpdateError(text: string) {
      updateError.textContent = text;
      updateError.classList.toggle("hidden", text.length === 0);
    },
    setUpdateBusy(busy: boolean) {
      updateBusy = busy;
      drawUpdate();
    },
    setToolDisplay(settings: ToolDisplaySettings) {
      currentToolDisplay = settings;
      toolSuccessSelect.value = settings.successExpansion;
      toolFailureSelect.value = settings.failureExpansion;
    },
    showLoading() {
      providers = [];
      providersList.replaceChildren();
      configuredSummary.textContent = "正在检查已配置的模型服务…";
      showListError("");
      loading.classList.remove("hidden");
    },
    showProviders(nextProviders: AuthProvider[]) {
      providers = nextProviders;
      loading.classList.add("hidden");
      showListError("");
      drawProviders();
    },
    showListError,
    showLoginWaiting(providerName: string) {
      selectTab("models");
      inLoginView = true;
      currentPrompt = null;
      setHeadingText(loginTitle, `配置 ${providerName}`);
      setLoginState("waiting");
      renderViews();
    },
    showPrompt(prompt: AuthPrompt) {
      if (!inLoginView) return;
      currentPrompt = prompt;
      promptMessage.textContent = prompt.message || "请输入";
      const isSelect = prompt.type === "select" && (prompt.options?.length ?? 0) > 0;
      promptSelect.classList.toggle("hidden", !isSelect);
      promptInput.classList.toggle("hidden", isSelect);
      if (isSelect) {
        promptSelect.replaceChildren();
        for (const option of prompt.options ?? []) {
          const item = document.createElement("option");
          item.value = option.id;
          item.textContent = option.description ? `${option.label} —\u00A0${option.description}` : option.label;
          promptSelect.append(item);
        }
      } else {
        promptInput.type = prompt.type === "secret" ? "password" : "text";
        promptInput.placeholder = prompt.placeholder ?? "";
        promptInput.value = "";
      }
      setLoginState("prompt");
      updateSubmitState();
      requestAnimationFrame(() => {
        if (isSelect) promptSelect.focus();
        else promptInput.focus();
      });
    },
    showLoginError(text: string) {
      if (!inLoginView) return;
      currentPrompt = null;
      setLoginState("error");
      showLoginErrorText(text);
    },
    exitLogin,
    showTerminalLoading() {
      terminalState = "loading";
      showTerminalErrorText("");
      syncTerminalControls();
    },
    showTerminalSettings(settings: TerminalSettings, options: { preserveDirty?: boolean } = {}) {
      const preserveDirty = options.preserveDirty === true && terminalDirty;
      if (!preserveDirty) {
        terminalToolSelect.value = settings.defaultTool;
        terminalPowerShellInput.value = settings.powerShellPath;
        terminalBashInput.value = settings.bashPath;
        terminalDirty = false;
        showTerminalErrorText("");
      }
      terminalState = "ready";
      syncTerminalControls();
    },
    showTerminalError(text: string) {
      if (terminalState === "loading") terminalState = "ready";
      syncTerminalControls();
      showTerminalErrorText(text);
    },
    setTerminalSaving(saving: boolean) {
      terminalState = saving ? "saving" : "ready";
      syncTerminalControls();
    },
    setTerminalPath(field: TerminalPathField, path: string) {
      if (terminalState !== "ready") return;
      const input = field === "powershell" ? terminalPowerShellInput : terminalBashInput;
      input.value = path;
      terminalDirty = true;
      showTerminalErrorText("");
      input.focus();
    },
  };
}

function formatPiSyncSummary(summary: PiSyncSummary): string {
  const parts = [
    `新增文件 ${summary.filesAdded}`,
    `更新文件 ${summary.filesUpdated}`,
    `未变化 ${summary.filesUnchanged}`,
    `跳过 ${summary.filesSkipped}`,
    `新增条目 ${summary.entriesAdded}`,
    `更新条目 ${summary.entriesUpdated}`,
  ];
  if (summary.sessionsCopied > 0) parts.push(`复制会话 ${summary.sessionsCopied}`);
  if (summary.sessionsUpdated > 0) parts.push(`更新会话 ${summary.sessionsUpdated}`);
  if (summary.sessionsSkipped > 0) parts.push(`跳过会话 ${summary.sessionsSkipped}`);
  if (summary.sessionsConflicts > 0) parts.push(`会话冲突 ${summary.sessionsConflicts}`);
  return parts.join(" · ");
}
