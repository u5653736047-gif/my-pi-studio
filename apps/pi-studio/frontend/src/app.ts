import { onAuthLoginResult, onAuthPrompt, onSessionChanged, onSessionEvent, onUpdateChanged, studioApi } from "./api/studio";
import { createAgentPresetSettings } from "./components/agent-preset-settings/agent-preset-settings";
import { createConfirmDialog } from "./components/confirm-dialog/confirm-dialog";
import { createContextIndicator } from "./components/context-indicator/context-indicator";
import { createConversationView } from "./components/conversation-view/conversation-view";
import {
  createNavigationRail,
  type NavigationRailView,
} from "./components/navigation-rail/navigation-rail";
import { createModelSelector } from "./components/model-selector/model-selector";
import { createPresetSelector } from "./components/preset-selector/preset-selector";
import { createPromptComposer } from "./components/prompt-composer/prompt-composer";
import { createRightSidebar } from "./components/right-sidebar/right-sidebar";
import type { FileSelection } from "./components/right-sidebar-files/right-sidebar-files";
import {
  createResourceSettings,
  resourceSettingsState,
  type ResourceSettingsState,
} from "./components/resource-settings/resource-settings";
import { createSessionList } from "./components/session-list/session-list";
import type { SessionProjectInfo } from "./components/session-row-popover/session-row-popover";
import {
  createSettingsDialog,
  type SettingsSyncState,
  type SettingsTab,
  type TerminalPathField,
} from "./components/settings-dialog/settings-dialog";
import { createSetupBanner } from "./components/setup-banner/setup-banner";
import {
  createTopNavigation,
  type TopNavigationView,
} from "./components/top-navigation/top-navigation";
import { createWorkspaceSelector } from "./components/workspace-selector/workspace-selector";
import { errorText } from "./lib/errors";
import type { AuthProvider } from "./models/auth";
import type { ModelProvider, ModelSelection } from "./models/model";
import type { AgentPreset, AgentPresetInput } from "./models/preset";
import type { PromptAttachment, PromptAttachmentKind } from "./models/prompt-attachment";
import type { PromptImage } from "./models/prompt-image";
import type { PromptReference } from "./models/prompt-reference";
import type { ResourceSnapshot, ProjectTrustInfo } from "./models/resources";
import type { ForkSessionTarget } from "./models/session";
import type { StudioSettings } from "./models/studio-settings";
import type { TerminalSettings } from "./models/terminal";
import type { UpdateSettings, UpdateStatus } from "./models/update";
import { AttentionStore } from "./state/attention";
import { ConversationStore } from "./state/conversation";
import {
  agentPresetStorageKey,
  defaultPresetLabel,
  resolveSelectedPresetId,
  resolveSessionPresetName,
} from "./state/presets";
import { detectCodeLanguage } from "./state/code-highlight";
import { workspaceWriteLocked } from "./state/file-edit";
import { composePromptMessage, createPromptAttachment } from "./state/prompt-attachments";
import { promptImagePayload } from "./state/prompt-images";
import { referenceLabel, selectionToReference } from "./state/prompt-references";
import {
  gitChangeCount,
  parseStoredRightSidebar,
  rightSidebarAvailableWidth,
  rightSidebarStorageKey,
} from "./state/right-sidebar";
import { RightSidebarStore } from "./state/right-sidebar-store";
import { RunClock } from "./state/run-clock";
import { isActive, listWorkspaceOptions, newSessionWorkspacePath, SessionStore, sessionWorkspaceKey, startupSessions } from "./state/sessions";
import { availableSlashCommands, type AppSlashCommandId, type SlashCommandSkill } from "./state/slash-commands";
import {
  effectiveToolDisplaySettings,
  studioSettingsFromLegacy,
  type LegacyStudioSettingsValues,
} from "./state/studio-settings";
import { normalizeTerminalSettings } from "./state/terminal";
import { resolveThemeMode, themeStorageKey, type ThemeMode } from "./state/theme";
import {
  toolDisplayStorageKey,
  type ToolDisplaySettings,
} from "./state/tool-display-settings";

const modelSelectionStorageKey = "pi-studio.model-selection";
const testModelAcceptedStorageKey = "pi-studio.test-model-accepted";

type WorkspaceMode = "no-session" | "draft" | "conversation";

export async function startApp(root: HTMLElement): Promise<void> {
  const legacyStudioSettings = readLegacyStudioSettings();
  let studioSettings = studioSettingsFromLegacy(legacyStudioSettings);
  let updateStatus: UpdateStatus = {
    enabled: false,
    currentVersion: "",
    availableVersion: null,
    automaticChecks: true,
    automaticDownloads: false,
    prereleases: studioSettings.updates.prereleases,
    lastCheck: null,
  };
  let studioSettingsBackendAvailable = false;
  let studioSettingsSaveQueue: Promise<void> = Promise.resolve();
  try {
    if (await studioApi.hasStudioSettings()) {
      studioSettings = await studioApi.getStudioSettings();
    } else {
      await studioApi.saveStudioSettings(studioSettings);
      removeLegacyStudioSettings();
    }
    studioSettingsBackendAvailable = true;
  } catch (cause) {
    console.warn("读取应用设置失败，使用本机兼容设置", cause);
  }

  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  let currentTheme = resolveThemeMode(studioSettings.theme, prefersDark);
  applyTheme(currentTheme);
  root.replaceChildren();

  const store = new SessionStore();
  const attentionStore = new AttentionStore();
  const runClock = new RunClock();
  const projectInfoCache = new Map<string, { info: SessionProjectInfo; at: number }>();
  const projectInfoRequests = new Map<string, Promise<void>>();
  const projectInfoTtl = 30_000;

  function resolveProjectInfo(projectPath: string): SessionProjectInfo | undefined {
    return projectInfoCache.get(sessionWorkspaceKey(projectPath))?.info;
  }

  function requestProjectInfo(projectPath: string): void {
    if (!projectPath) return;
    const key = sessionWorkspaceKey(projectPath);
    const cached = projectInfoCache.get(key);
    if (cached && Date.now() - cached.at < projectInfoTtl) return;
    if (projectInfoRequests.has(key)) return;
    const request = studioApi
      .gitStatus(projectPath)
      .then((status) => {
        projectInfoCache.set(key, {
          at: Date.now(),
          info: {
            repository: status.repository,
            branch: status.branch,
            detached: status.detached,
            changes: status.changes.length,
          },
        });
        sessionList.refreshPopover();
      })
      .catch((cause) => {
        console.warn("读取工作区 Git 状态失败", cause);
      })
      .finally(() => {
        projectInfoRequests.delete(key);
      });
    projectInfoRequests.set(key, request);
  }
  let modelProviders: ModelProvider[] = [];
  let modelProvidersLoading = false;
  let modelProvidersError = "";
  let modelProvidersRequested = false;
  let modelProvidersRequest: Promise<void> | null = null;
  let defaultModelSelection = studioSettings.defaultModel;
  let agentPresets: AgentPreset[] = [];
  let agentPresetsLoading = false;
  let agentPresetsError = "";
  let agentPresetsRequested = false;
  let agentPresetsRequest: Promise<void> | null = null;
  let selectedPresetId = studioSettings.selectedAgentPresetId;
  let toolDisplaySettings = effectiveToolDisplaySettings(studioSettings.toolDisplay);
  let testModelAccepted = studioSettings.testModelAccepted;

  function queueStudioSettingsSave(): Promise<void> {
    if (!studioSettingsBackendAvailable) return Promise.resolve();
    const save = studioSettingsSaveQueue.then(() => studioApi.saveStudioSettings(studioSettings));
    studioSettingsSaveQueue = save.catch((cause) => {
      console.warn("保存应用设置失败", cause);
    });
    return save;
  }

  function updateStudioSettings(update: (current: StudioSettings) => StudioSettings): Promise<void> {
    studioSettings = update(studioSettings);
    return queueStudioSettingsSave();
  }

  const conversationStore = new ConversationStore();
  const hydratedConversations = new Set<string>();
  const hydratingConversations = new Set<string>();
  const conversationErrors = new Map<string, string>();
  let syncViewState: SettingsSyncState = {
    info: null,
    loading: false,
    busy: null,
    error: "",
    result: null,
  };
  let piSyncInfoRequest: Promise<void> | null = null;
  const agentPresetSettings = createAgentPresetSettings({
    onCreate: createAgentPreset,
    onUpdate: updateAgentPreset,
    onDelete: deleteAgentPreset,
  });
  let resourceViewState: ResourceSettingsState = resourceSettingsState({
    version: 1,
    skillsEnabled: true,
    agentsFilesEnabled: true,
    disabledSkills: [],
    skillPaths: [],
  });
  let resourceSlashSkills: SlashCommandSkill[] = [];
  let resourceRequest: Promise<void> | null = null;
  const promptedTrustProjects = new Set<string>();
  const resourceSettingsView = createResourceSettings({
    async onRefresh() {
      await refreshResourceSettings();
    },
    async onSaveSettings(settings) {
      const saved = await studioApi.saveResourceSettings(settings);
      resourceViewState = { ...resourceViewState, settings: saved, busy: false };
      resourceSettingsView.render(resourceViewState);
      await refreshResourceSnapshot();
    },
    async onTrustChange(trusted) {
      const projectPath = currentResourceProjectPath();
      if (!projectPath) return;
      resourceViewState = { ...resourceViewState, busy: true, error: "" };
      resourceSettingsView.render(resourceViewState);
      try {
        await studioApi.setProjectTrust(projectPath, trusted);
      } catch (cause) {
        resourceViewState = { ...resourceViewState, busy: false, error: errorText(cause) };
        resourceSettingsView.render(resourceViewState);
        return;
      }
      await refreshResourceSettings(true);
    },
  });
  const settingsDialog = createSettingsDialog({
    onThemeChange(theme) {
      currentTheme = theme;
      applyTheme(theme);
      updateStudioSettings((current) => ({ ...current, theme }));
    },
    onToolDisplayChange(settings) {
      toolDisplaySettings = settings;
      updateStudioSettings((current) => ({
        ...current,
        toolDisplay: {
          successExpansion: settings.successExpansion,
          failureExpansion: settings.failureExpansion,
        },
      }));
      render();
    },
    onConfigure(providerId) {
      void startAuthLogin(providerId);
    },
    onPromptSubmit(promptId, value) {
      void answerAuthPrompt(promptId, value);
    },
    onCancelLogin() {
      void cancelAuthLogin();
    },
    onRemove(providerId) {
      void removeAuthCredential(providerId);
    },
    onImportFromPi() {
      void importFromPi();
    },
    onExportToPi(includeSessions) {
      void exportToPi(includeSessions);
    },
    onTerminalSave(settings) {
      void saveTerminalSettings(settings);
    },
    onTerminalBrowse(field) {
      void browseTerminalExecutable(field);
    },
    onCheckForUpdates() {
      void checkForUpdates();
    },
    onUpdateSettingsChange(settings) {
      void saveUpdateSettings(settings);
    },
    onTabChange(tab) {
      if (tab === "presets") {
        void ensureAgentPresets(true);
      } else {
        agentPresetSettings.resetView();
      }
      if (tab === "terminal") {
        settingsDialog.showTerminalSettings(studioSettings.terminal, { preserveDirty: true });
      }
      if (tab === "resources") void refreshResourceSettings();
      if (tab === "sync") void refreshPiSyncInfo();
      if (tab === "updates") void refreshUpdateStatus();
    },
    onClose() {
      agentPresetSettings.resetView();
      resourceSettingsView.resetView();
      settingsDialog.showTerminalSettings(studioSettings.terminal);
    },
  }, {
    agentPresetSettings: agentPresetSettings.element,
    resourceSettings: resourceSettingsView.element,
  });
  settingsDialog.setTheme(currentTheme);
  settingsDialog.setToolDisplay(toolDisplaySettings);
  settingsDialog.showTerminalSettings(studioSettings.terminal);
  settingsDialog.renderSync(syncViewState);
  settingsDialog.renderUpdate(updateStatus);
  onUpdateChanged((status) => {
    applyUpdateStatus(status);
  });
  void refreshUpdateStatus();
  const presetSelector = createPresetSelector({
    onOpen() {
      void ensureAgentPresets();
    },
    onSelect(presetId) {
      selectAgentPreset(presetId);
    },
    onOpenSettings() {
      openSettings("presets");
    },
  });
  const modelSelector = createModelSelector({
    onOpen() {
      void ensureModelProviders();
    },
    onSelect(selection) {
      void selectModel(selection);
    },
    onOpenSettings() {
      openSettings("models");
    },
  });
  const workspaceSelector = createWorkspaceSelector({
    onSelectWorkspace: createSessionInWorkspace,
    onPickWorkspace() {
      void pickWorkspace();
    },
  });
  const contextIndicator = createContextIndicator({
    onOpenDetails() {
      const panel = rightSidebarStore.snapshot();
      if (!panel.open || panel.view !== "info") rightSidebarStore.toggleView("info");
    },
  });
  const composer = createPromptComposer({
    onSend: sendPrompt,
    onStop: stopSession,
    onPickFiles: pickPromptFiles,
    onPickFolders: pickPromptFolders,
    onCommand: runSlashCommand,
    onOpenReference: (reference) => rightSidebarStore.revealFile(reference.relativePath || reference.path),
  }, {
    presetSelector: presetSelector.element,
    modelSelector: modelSelector.element,
    contextIndicator: contextIndicator.element,
    workspaceSelector: workspaceSelector.element,
  });
  const conversationView = createConversationView({
    onRetry(sessionId) {
      void hydrateConversation(sessionId);
    },
    onFork(sessionId, target) {
      void forkSession(sessionId, target);
    },
    onLoadImage: loadPastedImage,
  });
  const confirmDialog = createConfirmDialog();
  const setupBanner = createSetupBanner({
    onConfigure() {
      openSettings("models");
    },
    onUseTestModel() {
      testModelAccepted = true;
      updateStudioSettings((current) => ({ ...current, testModelAccepted: true }));
      scheduleRender();
    },
  });
  let topNavigation!: TopNavigationView;
  const sessionList = createSessionList({
    onCreate: createDefaultSession,
    onCreateInWorkspace: createSessionInWorkspace,
    onPickWorkspace: () => {
      void pickWorkspace();
    },
    onSelect: selectSession,
    onRename(sessionId, name) {
      void renameSession(sessionId, name);
    },
    onFork(sessionId) {
      void forkSession(sessionId);
    },
    onDelete(sessionId) {
      void deleteSession(sessionId);
    },
    onCollapseChange(collapsed) {
      topNavigation.setSessionsExpanded(!collapsed);
      navigationRail.setSessionsExpanded(!collapsed);
      if (collapsed) topNavigation.focusSessions();
    },
    resolveProjectInfo,
    requestProjectInfo,
  });
  let navigationRail!: NavigationRailView;
  const rightSidebarStore = new RightSidebarStore(
    studioApi,
    parseStoredRightSidebar(readStorageValue(rightSidebarStorageKey)),
  );
  topNavigation = createTopNavigation({
    onToggleSessions: () => sessionList.toggleCollapsed(),
    onTogglePanelView: (view) => rightSidebarStore.toggleView(view),
  });
  topNavigation.setSessionsExpanded(!sessionList.isCollapsed());
  navigationRail = createNavigationRail({
    onToggleSessions: () => {
      if (sessionList.isCollapsed()) sessionList.toggleCollapsed();
    },
    onOpenSettings: () => openSettings("appearance"),
  });
  navigationRail.setSessionsExpanded(!sessionList.isCollapsed());

  const shell = document.createElement("div");
  shell.className = "app-shell";
  const body = document.createElement("div");
  body.className = "app-body";
  const workspace = document.createElement("main");
  workspace.className = "workspace";
  workspace.append(conversationView.element, setupBanner.element, composer.element);
  body.append(navigationRail.element, sessionList.element, workspace);

  const rightSidebar = createRightSidebar({
    onGitMode: (mode) => rightSidebarStore.setGitMode(mode),
    onToggleGroup: (group) => rightSidebarStore.toggleGroup(group),
    onToggleChange: (id) => rightSidebarStore.toggleChange(id),
    onToggleCommit: (hash) => rightSidebarStore.toggleCommit(hash),
    onRefresh: () => refreshRightSidebar(),
    onAskPiCommit: () => composer.setMessage("提交这些变更"),
    onAttachFile: (path) => attachWorkspaceFile(path),
    onOpenFile: (path) => rightSidebarStore.openFile(path),
    onFileQuery: (query) => rightSidebarStore.setFileQuery(query),
    onToggleFolder: (path) => rightSidebarStore.toggleFolder(path),
    onRefreshTree: () => void rightSidebarStore.refreshFiles(),
    onShowTree: () => rightSidebarStore.showTree(),
    onShowFile: (path) => rightSidebarStore.showFile(path),
    onCloseFileTab: (path) => void closeFileTabWithConfirm(path),
    onReloadFile: (path) => void reloadFileWithConfirm(path),
    onDiscardFile: (path) => {
      rightSidebarStore.setDirty(path, false);
      rightSidebarStore.reloadFile(path, true);
    },
    onTogglePreview: (path) => rightSidebarStore.togglePreview(path),
    onToggleLock: (path) => rightSidebarStore.toggleLock(path),
    onDirtyChange: (path, dirty) => rightSidebarStore.setDirty(path, dirty),
    onSaveFile: async (path, text, overwrite) => {
      const result = overwrite
        ? await rightSidebarStore.overwriteFile(path, text)
        : await rightSidebarStore.saveFile(path, text);
      return !result.conflict;
    },
    onQuoteSelection: (selection) => quoteSelection(selection),
    onOpenInBrowser: (path) => rightSidebarStore.openLocalFile(path),
    onNewPage: () => rightSidebarStore.newPage(),
    onShowHome: () => rightSidebarStore.showHome(),
    onShowPage: (id) => rightSidebarStore.showPage(id),
    onClosePage: (id) => rightSidebarStore.closePage(id),
    onStepPage: (delta) => rightSidebarStore.stepPage(delta),
    onReloadPage: () => rightSidebarStore.reloadPage(),
    onNavigate: (address) => {
      rightSidebarStore.navigate(address);
    },
    onOpenUrl: (url) => rightSidebarStore.openUrl(url),
    onPageLoaded: (id, href) => rightSidebarStore.reportPageLoaded(id, href),
    onOpenExternal: (url) => {
      void studioApi.openExternalURL(url).catch((cause) => {
        console.warn("在系统浏览器中打开失败", cause);
      });
    },
    onWidth: (width) => rightSidebarStore.setWidth(width),
    onCollapse: () => rightSidebarStore.close(),
    onFullscreenChange: (fullscreen) => rightSidebarStore.setFullscreen(fullscreen),
    resolvePath: (relative) => rightSidebarStore.workspaceFilePath(relative),
  }, {
    width: () => rightSidebarStore.displayedWidth(),
    measureAvailable: () => rightSidebarAvailableWidth(workspace.clientWidth, rightSidebar.element.offsetWidth),
  });
  body.append(rightSidebar.element);
  rightSidebarStore.subscribe(() => {
    rightSidebar.render(rightSidebarStore.snapshot());
    scheduleRender();
  });
  const rightSidebarObserver = new ResizeObserver(() => {
    rightSidebarStore.setAvailableWidth(
      rightSidebarAvailableWidth(workspace.clientWidth, rightSidebar.element.offsetWidth),
    );
  });
  rightSidebarObserver.observe(workspace);

  function refreshRightSidebar(): void {
    rightSidebarStore.refresh();
    for (const path of rightSidebarStore.snapshot().files.tabs) rightSidebarStore.reloadFile(path);
  }

  function attachWorkspaceFile(relative: string): void {
    const attachment = createPromptAttachment("file", rightSidebarStore.workspaceFilePath(relative));
    if (!attachment) {
      composer.showError("无法把这个文件添加到输入区");
      return;
    }
    composer.addPathAttachments([attachment]);
  }

  shell.append(topNavigation.element, body);
  root.append(shell, settingsDialog.element, confirmDialog.element);

  document.addEventListener("keydown", handleShortcut);

  let activeLogin: { loginId: string; providerId: string } | null = null;
  let providerCache: AuthProvider[] = [];
  let draft: { projectPath: string } | null = null;
  let creatingSession = false;

  let renderQueued = false;

  function scheduleRender(): void {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      render();
    });
  }

  function render(): void {
    const selected = store.selected;
    const mode: WorkspaceMode = draft ? "draft" : selected ? "conversation" : "no-session";
    workspace.dataset.mode = mode;
    const projectPath = draft?.projectPath ?? selected?.projectPath ?? "";
    rightSidebarStore.setProjectPath(projectPath);
    rightSidebarStore.setAgentLocked(workspaceWriteLocked(store.list(), projectPath));
    const sidebar = rightSidebarStore.snapshot();
    const panelEnabled = projectPath.length > 0;
    const changeCount = gitChangeCount(sidebar.git.status);
    sessionList.render(
      store.list(),
      store.selectedId,
      (session) => attentionStore.attentionFor(session, session.id === store.selectedId),
      { runElapsed: (sessionId) => runClock.elapsedFor(sessionId) },
    );
    setupBanner.element.hidden = !shouldShowSetupBanner(mode);
    topNavigation.render({
      session: selected,
      presetName: selected ? resolveSessionPresetName(selected, agentPresets) : "",
      runStartedAt: selected?.state === "busy" ? runClock.startedFor(selected.id) : undefined,
      panel: {
        view: sidebar.view,
        open: sidebar.open && sidebar.fits,
        enabled: panelEnabled,
        disabledReason: panelEnabled ? "" : "选择工作区后才能打开面板",
        changeCount,
        hasChanges: changeCount > 0,
      },
    });
    conversationView.render({
      session: selected,
      entries: selected ? conversationStore.entries(selected.id) : [],
      loading: selected ? hydratingConversations.has(selected.id) : false,
      error: selected ? conversationErrors.get(selected.id) ?? "" : "",
      toolDisplay: toolDisplaySettings,
    });
    workspaceSelector.render({
      options: listWorkspaceOptions(store.list(), draft?.projectPath ?? ""),
      currentPath: draft?.projectPath ?? "",
      visible: mode === "draft",
      enabled: !creatingSession,
    });
    contextIndicator.render({
      metrics: selected ? conversationStore.metrics(selected.id) : undefined,
    });
    rightSidebar.renderInfo({
      model: selected?.model ?? "",
      thinkingLevel: selected?.thinkingLevel ?? "",
      terminal: terminalLabel(),
      createdAt: selected?.createdAt ?? "",
      agentsPath: workspaceAgentsPath(),
      metrics: selected ? conversationStore.metrics(selected.id) : undefined,
      entries: selected ? conversationStore.entries(selected.id) : [],
    });
    composer.render({
      placement: mode === "conversation" ? "bottom" : "center",
      canEdit: !creatingSession && (!selected || isActive(selected.state)),
      canSend: !creatingSession && (!selected || selected.state === "running" || selected.state === "error"),
      canStop: selected?.state === "busy",
      draftKey: draft ? `draft:${sessionWorkspaceKey(draft.projectPath)}` : selected ? `session:${selected.id}` : "welcome",
      error: "",
      slashCommands: availableSlashCommands({
        hasReadySession: !!selected?.hasUserMessages && (selected.state === "running" || selected.state === "error"),
        hasBusySession: selected?.state === "busy",
        skills: resourceSlashSkills,
      }),
    });
    presetSelector.render({
      presets: agentPresets,
      selectedPresetId: currentAgentPreset()?.id ?? null,
      loading: agentPresetsLoading,
      error: agentPresetsError,
      visible: mode !== "conversation",
      enabled: !creatingSession,
    });
    agentPresetSettings.render({
      presets: agentPresets,
      loading: agentPresetsLoading,
      error: agentPresetsError,
    });
    modelSelector.render({
      providers: modelProviders,
      selection: currentModelSelection(),
      loading: modelProvidersLoading,
      error: modelProvidersError,
      enabled: true,
    });
  }

  function currentResourceProjectPath(): string {
    return draft?.projectPath ?? store.selected?.projectPath ?? "";
  }

  function applyResourceSnapshot(snapshot: ResourceSnapshot): void {
    resourceViewState = { ...resourceViewState, snapshot, loading: false, busy: false };
    resourceSlashSkills = snapshot.skills
      .map((skill) => ({ name: skill.name, description: skill.description }));
    resourceSettingsView.render(resourceViewState);
    scheduleRender();
  }

  async function refreshResourceSettings(force = false): Promise<void> {
    if (resourceRequest) {
      if (!force) return resourceRequest;
      await resourceRequest;
    }
    const projectPath = currentResourceProjectPath();
    resourceViewState = { ...resourceViewState, loading: true, error: "", projectPath };
    resourceSettingsView.render(resourceViewState);
    resourceRequest = (async () => {
      try {
        const sessionID = store.selectedId ?? "";
        const [settings, snapshot, trust] = await Promise.all([
          studioApi.getResourceSettings(),
          studioApi.listResources(sessionID, projectPath),
          projectPath ? studioApi.getProjectTrust(projectPath) : Promise.resolve(null),
        ]);
        resourceViewState = {
          ...resourceViewState,
          loading: false,
          busy: false,
          settings,
          snapshot,
          trust: trust as ProjectTrustInfo | null,
          projectPath,
        };
        resourceSlashSkills = snapshot.skills
          .map((skill) => ({ name: skill.name, description: skill.description }));
        resourceSettingsView.render(resourceViewState);
        scheduleRender();
      } catch (cause) {
        resourceViewState = {
          ...resourceViewState,
          loading: false,
          busy: false,
          error: errorText(cause),
        };
        resourceSettingsView.render(resourceViewState);
      } finally {
        resourceRequest = null;
      }
    })();
    return resourceRequest;
  }

  async function refreshResourceSnapshot(): Promise<void> {
    try {
      const snapshot = store.selectedId
        ? await studioApi.reloadResources(store.selectedId)
        : await studioApi.listResources("", currentResourceProjectPath());
      applyResourceSnapshot(snapshot);
    } catch (cause) {
      resourceViewState = {
        ...resourceViewState,
        busy: false,
        error: errorText(cause),
      };
      resourceSettingsView.render(resourceViewState);
    }
  }

  async function ensureWorkspaceTrust(projectPath: string): Promise<void> {
    const path = projectPath.trim();
    if (!path || promptedTrustProjects.has(path)) return;
    promptedTrustProjects.add(path);
    try {
      const trust = await studioApi.getProjectTrust(path);
      if (!trust.required || trust.decision !== "none") return;
      const trusted = await confirmDialog.confirm({
        title: "加载工作区技能？",
        body: "该工作区包含 .agents/skills 或 .pi/skills。信任后会把这些技能加载到会话中。技能可以指示模型执行命令，请只信任你了解的工作区。",
        confirmText: "信任并加载",
        cancelText: "不加载",
      });
      await studioApi.setProjectTrust(path, trusted);
      await refreshResourceSettings(true);
    } catch (cause) {
      console.warn("检查工作区信任失败", cause);
    }
  }

  function selectSession(sessionId: string | null): void {
    const targetPath = store.list().find((item) => item.id === sessionId)?.projectPath ?? "";
    guardUnsaved(targetPath, () => {
      composer.clearError();
      if (sessionId) draft = null;
      store.select(sessionId);
      if (sessionId) {
        attentionStore.markViewed(sessionId);
        void hydrateConversation(sessionId);
      }
      const projectPath = store.selected?.projectPath ?? "";
      if (projectPath) void ensureWorkspaceTrust(projectPath);
      void refreshResourceSettings();
    });
  }

  function shouldShowSetupBanner(mode: WorkspaceMode): boolean {
    if (mode === "conversation") return false;
    if (testModelAccepted) return false;
    if (!modelProvidersRequested || modelProvidersLoading || modelProvidersError) return false;
    return modelProviders.length === 0;
  }

  async function hydrateConversation(sessionId: string): Promise<void> {
    if (hydratedConversations.has(sessionId) || hydratingConversations.has(sessionId)) return;
    hydratingConversations.add(sessionId);
    conversationErrors.delete(sessionId);
    scheduleRender();
    try {
      const events = await studioApi.sessionEvents(sessionId);
      conversationStore.replaceEvents(sessionId, events);
      hydratedConversations.add(sessionId);
    } catch (cause) {
      conversationErrors.set(sessionId, errorText(cause));
    } finally {
      hydratingConversations.delete(sessionId);
      scheduleRender();
    }
  }

  function handleShortcut(event: KeyboardEvent): void {
    if (!(event.ctrlKey || event.metaKey)) {
      if (event.key === "Escape" && settingsDialog.isOpen) {
        settingsDialog.close();
      }
      return;
    }
    if (settingsDialog.isOpen || confirmDialog.isOpen) return;
    const key = event.key.toLowerCase();
    if (key === "n") {
      event.preventDefault();
      createDefaultSession();
    }
    if (key === "k") {
      event.preventDefault();
      sessionList.focusSearch();
    }
    if (key === "b") {
      event.preventDefault();
      sessionList.toggleCollapsed();
    }
    if (key === "l" && (!store.selected || store.selected.state === "running" || store.selected.state === "error")) {
      event.preventDefault();
      composer.focusInput();
    }
  }

  async function pickPromptFiles(): Promise<PromptAttachment[]> {
    const paths = await studioApi.pickPromptFiles();
    return toPromptAttachments("file", paths);
  }

  async function pickPromptFolders(): Promise<PromptAttachment[]> {
    const paths = await studioApi.pickPromptFolders();
    return toPromptAttachments("folder", paths);
  }

  function toPromptAttachments(kind: PromptAttachmentKind, paths: string[]): PromptAttachment[] {
    return paths.map((path) => {
      const attachment = createPromptAttachment(kind, path);
      if (!attachment) throw new Error("系统返回了无效的附件路径");
      return attachment;
    });
  }

  async function pickWorkspace(): Promise<void> {
    try {
      const projectPath = await studioApi.pickProject();
      if (!projectPath) return;
      startDraft(projectPath);
    } catch (cause) {
      composer.showError(errorText(cause));
    }
  }

  function createSessionInWorkspace(projectPath: string): void {
    startDraft(projectPath);
  }

  function createDefaultSession(): void {
    const projectPath = draft?.projectPath ?? newSessionWorkspacePath(store.list(), store.selected);
    if (!projectPath) {
      void pickWorkspace();
      return;
    }
    createSessionInWorkspace(projectPath);
  }

  function startDraft(projectPath: string): void {
    guardUnsaved(projectPath, () => {
      draft = { projectPath };
      store.select(null);
      composer.clearError();
      render();
      composer.focusInput();
      void ensureWorkspaceTrust(projectPath);
      void refreshResourceSettings();
    });
  }

  /** Asks before an action that drops unsaved edits of another workspace. */
  function guardUnsaved(targetPath: string, proceed: () => void): void {
    const current = rightSidebarStore.snapshot().projectPath;
    if (
      !rightSidebarStore.hasDirtyFiles()
      || sessionWorkspaceKey(targetPath) === sessionWorkspaceKey(current)
    ) {
      proceed();
      return;
    }
    void confirmDiscardUnsaved().then((confirmed) => {
      if (confirmed) proceed();
    });
  }

  async function confirmDiscardUnsaved(): Promise<boolean> {
    return confirmDialog.confirm({
      title: "放弃未保存的修改？",
      body: "右侧栏有未保存的文件修改。继续操作会丢弃这些修改。",
      confirmText: "放弃修改",
      danger: true,
    });
  }

  async function closeFileTabWithConfirm(path: string): Promise<void> {
    if (rightSidebarStore.snapshot().files.dirty.includes(path)) {
      const confirmed = await confirmDialog.confirm({
        title: "关闭未保存的文件？",
        body: `${path} 有未保存的修改，关闭后这些修改会丢失。`,
        confirmText: "放弃修改",
        danger: true,
      });
      if (!confirmed) return;
    }
    rightSidebarStore.closeFileTab(path);
  }

  async function reloadFileWithConfirm(path: string): Promise<void> {
    if (rightSidebarStore.snapshot().files.dirty.includes(path)) {
      const confirmed = await confirmDialog.confirm({
        title: "重新读取未保存的文件？",
        body: `${path} 有未保存的修改，重新读取会丢弃这些修改。`,
        confirmText: "放弃修改",
        danger: true,
      });
      if (!confirmed) return;
      rightSidebarStore.setDirty(path, false);
    }
    rightSidebarStore.reloadFile(path, true);
  }

  function terminalLabel(): string {
    const tool = studioSettings.terminal.defaultTool;
    if (tool === "bash") return "Bash";
    if (tool === "powershell") return "PowerShell";
    return "跟随 Pi 默认";
  }

  function workspaceAgentsPath(): string | null {
    const paths = rightSidebarStore.snapshot().files.paths;
    return paths.find((path) => path.toLowerCase() === "agents.md") ?? null;
  }

  function quoteSelection(selection: FileSelection): boolean {
    const reference = selectionToReference({
      path: rightSidebarStore.workspaceFilePath(selection.path),
      relativePath: selection.path,
      text: selection.text,
      from: selection.from,
      to: selection.to,
      language: detectCodeLanguage(selection.path),
      unsaved: selection.unsaved,
      note: selection.note,
    });
    if (!reference) return false;
    return composer.addReferences([reference]);
  }

  async function sendPrompt(
    message: string,
    attachments: PromptAttachment[],
    references: PromptReference[],
    images: PromptImage[] = [],
  ): Promise<boolean> {
    const prompt = composePromptMessage(message, attachments, references);
    const composed = attachments.length > 0 || references.length > 0;
    const sessionName = message.trim()
      || (references[0] ? `引用 ${referenceLabel(references[0])}` : "")
      || (images[0] ? images[0].name : "");
    if (!draft) {
      const sessionId = store.selectedId;
      if (sessionId) {
        await studioApi.sendPrompt(sessionId, prompt, promptImagePayload(images));
        return true;
      }
    }
    if (creatingSession) return false;
    creatingSession = true;
    render();
    try {
      if (!draft) {
        const projectPath = await studioApi.pickProject();
        if (!projectPath) return false;
        draft = { projectPath };
      }
      const pending = draft;
      if (!agentPresetsRequested || agentPresetsRequest) {
        await ensureAgentPresets();
      }
      const selectedPreset = currentAgentPreset();
      const info = await studioApi.createSession({
        name: composed && sessionName ? sessionName : undefined,
        projectPath: pending.projectPath,
        allowDuplicate: true,
        providerId: defaultModelSelection?.providerId,
        modelId: defaultModelSelection?.modelId,
        thinkingLevel: defaultModelSelection?.thinkingLevel,
        presetName: selectedPreset ? selectedPreset.name : defaultPresetLabel,
        tools: selectedPreset ? [...selectedPreset.tools] : undefined,
      });
      draft = null;
      store.upsert(info);
      selectSession(info.id);
      await studioApi.sendPrompt(info.id, prompt, promptImagePayload(images));
      return true;
    } finally {
      creatingSession = false;
      render();
    }
  }

  const pastedImageCache = new Map<string, string>();

  /** Reads one image the user pasted so the transcript can show it again. The
   * session file keeps the bytes, so the path is the only key. */
  async function loadPastedImage(path: string): Promise<string> {
    const cached = pastedImageCache.get(path);
    if (cached) return cached;
    const file = await studioApi.readExternalFile(path);
    const image = file.image;
    if (!image?.data) return "";
    const source = `data:${image.mime};base64,${image.data}`;
    pastedImageCache.set(path, source);
    return source;
  }

  async function stopSession(): Promise<void> {
    const sessionId = store.selectedId;
    if (!sessionId) return;
    await studioApi.stopSession(sessionId);
  }

  async function runSlashCommand(command: AppSlashCommandId): Promise<void> {
    switch (command) {
      case "new":
        createDefaultSession();
        return;
      case "settings":
        openSettings("appearance");
        return;
      case "model":
        modelSelector.open();
        return;
      case "stop":
        await stopSession();
        composer.focusInput();
        return;
      case "compact":
        await compactSelectedSession();
        composer.focusInput();
        return;
    }
  }

  async function compactSelectedSession(): Promise<void> {
    const sessionId = store.selectedId;
    if (!sessionId) return;
    await studioApi.compactSession(sessionId);
  }

  async function renameSession(sessionId: string, name: string): Promise<void> {
    try {
      await studioApi.renameSession(sessionId, name);
    } catch (cause) {
      composer.showError(errorText(cause));
    }
  }

  async function forkSession(sessionId: string, target: ForkSessionTarget = {}): Promise<void> {
    try {
      const fork = await studioApi.forkSession(sessionId, target);
      draft = null;
      store.upsert(fork);
      selectSession(fork.id);
    } catch (cause) {
      composer.showError(errorText(cause));
    }
  }

  async function deleteSession(sessionId: string): Promise<void> {
    const session = store.list().find((item) => item.id === sessionId);
    if (!session) return;
    const confirmed = await confirmDialog.confirm({
      title: `删除会话 ${session.name || "未命名会话"}`,
      body: "删除后会永久移除本机保存的会话记录、运行过程和 Pi 会话文件。此操作不会影响工作区文件，且无法撤销。",
      confirmText: "删除",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await studioApi.deleteSession(sessionId);
      const wasSelected = store.selectedId === sessionId;
      store.remove(sessionId);
      hydratedConversations.delete(sessionId);
      conversationErrors.delete(sessionId);
      if (wasSelected) selectSession(store.list()[0]?.id ?? null);
    } catch (cause) {
      composer.showError(errorText(cause));
    }
  }

  function selectedSessionModel(): ModelSelection | null {
    const selected = store.selected;
    if (!selected?.modelProviderId || !selected.modelId) return null;
    return {
      providerId: selected.modelProviderId,
      modelId: selected.modelId,
      thinkingLevel: selected.thinkingLevel || "medium",
    };
  }

  function currentModelSelection(): ModelSelection | null {
    if (!store.selected) return defaultModelSelection;
    const selection = selectedSessionModel();
    if (!selection || selection.providerId === "faux") return null;
    return selection;
  }

  function sameModelSelection(a: ModelSelection | null, b: ModelSelection | null): boolean {
    return a?.providerId === b?.providerId
      && a?.modelId === b?.modelId
      && a?.thinkingLevel === b?.thinkingLevel;
  }

  async function selectModel(selection: ModelSelection): Promise<void> {
    defaultModelSelection = selection;
    updateStudioSettings((current) => ({ ...current, defaultModel: { ...selection } }));
    render();

    const selected = store.selected;
    if (!selected || !isActive(selected.state)) return;
    if (sameModelSelection(selectedSessionModel(), selection)) return;
    try {
      await studioApi.setSessionModel(selected.id, selection);
    } catch (cause) {
      composer.showError(errorText(cause));
    }
  }

  async function ensureModelProviders(force = false): Promise<void> {
    if (modelProvidersRequest) {
      if (!force) return modelProvidersRequest;
      await modelProvidersRequest;
      return ensureModelProviders(true);
    }
    if (modelProvidersRequested && !force) return;

    modelProvidersRequested = true;
    modelProvidersLoading = true;
    modelProvidersError = "";
    scheduleRender();
    modelProvidersRequest = (async () => {
      try {
        modelProviders = await studioApi.listConfiguredModelProviders();
        validateDefaultModelSelection();
      } catch (cause) {
        modelProvidersError = errorText(cause);
        modelProvidersRequested = false;
      } finally {
        modelProvidersLoading = false;
        modelProvidersRequest = null;
        scheduleRender();
      }
    })();
    return modelProvidersRequest;
  }

  function validateDefaultModelSelection(): void {
    if (!defaultModelSelection) return;
    const provider = modelProviders.find((item) => item.id === defaultModelSelection?.providerId);
    const model = provider?.models.find((item) => item.id === defaultModelSelection?.modelId);
    if (!provider || !model) {
      defaultModelSelection = null;
      updateStudioSettings((current) => ({ ...current, defaultModel: null }));
      return;
    }
    if (model.thinkingLevels.includes(defaultModelSelection.thinkingLevel)) return;
    defaultModelSelection = {
      ...defaultModelSelection,
      thinkingLevel: model.thinkingLevels.includes("medium") ? "medium" : model.thinkingLevels[0] ?? "medium",
    };
    const nextSelection = { ...defaultModelSelection };
    updateStudioSettings((current) => ({ ...current, defaultModel: nextSelection }));
  }

  function currentAgentPreset(): AgentPreset | null {
    const validId = resolveSelectedPresetId(selectedPresetId, agentPresets);
    if (!validId) return null;
    return agentPresets.find((preset) => preset.id === validId) ?? null;
  }

  function selectAgentPreset(presetId: string | null): void {
    selectedPresetId = resolveSelectedPresetId(presetId, agentPresets);
    updateStudioSettings((current) => ({ ...current, selectedAgentPresetId: selectedPresetId }));
    render();
  }

  async function ensureAgentPresets(force = false): Promise<void> {
    if (agentPresetsRequest) {
      if (!force) return agentPresetsRequest;
      await agentPresetsRequest;
      return ensureAgentPresets(true);
    }
    if (agentPresetsRequested && !force) return;

    agentPresetsRequested = true;
    agentPresetsLoading = true;
    agentPresetsError = "";
    scheduleRender();
    agentPresetsRequest = (async () => {
      try {
        agentPresets = await studioApi.listAgentPresets();
        const nextSelectedId = resolveSelectedPresetId(selectedPresetId, agentPresets);
        if (nextSelectedId !== selectedPresetId) {
          selectedPresetId = nextSelectedId;
          updateStudioSettings((current) => ({ ...current, selectedAgentPresetId: nextSelectedId }));
        }
      } catch (cause) {
        agentPresetsError = errorText(cause);
        agentPresetsRequested = false;
      } finally {
        agentPresetsLoading = false;
        agentPresetsRequest = null;
        scheduleRender();
      }
    })();
    return agentPresetsRequest;
  }

  async function createAgentPreset(input: AgentPresetInput): Promise<void> {
    await studioApi.createAgentPreset(input);
    await ensureAgentPresets(true);
  }

  async function updateAgentPreset(id: string, input: AgentPresetInput): Promise<void> {
    await studioApi.updateAgentPreset(id, input);
    await ensureAgentPresets(true);
  }

  async function deleteAgentPreset(preset: AgentPreset): Promise<void> {
    const confirmed = await confirmDialog.confirm({
      title: `删除预设 ${preset.name}`,
      body: "删除后不会影响已创建的会话，但新建会话时将无法再选择这个预设。",
      confirmText: "删除",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await studioApi.deleteAgentPreset(preset.id);
      await ensureAgentPresets(true);
    } catch (cause) {
      agentPresetsError = errorText(cause);
      scheduleRender();
    }
  }

  function updateSyncView(update: Partial<SettingsSyncState>): void {
    syncViewState = { ...syncViewState, ...update };
    settingsDialog.renderSync(syncViewState);
  }

  async function refreshPiSyncInfo(force = false): Promise<void> {
    if (piSyncInfoRequest) {
      if (!force) return piSyncInfoRequest;
      await piSyncInfoRequest;
      return refreshPiSyncInfo(true);
    }
    piSyncInfoRequest = (async () => {
      updateSyncView({ loading: true, error: "" });
      try {
        const info = await studioApi.getPiSyncInfo();
        updateSyncView({ info, loading: false });
      } catch (cause) {
        updateSyncView({ loading: false, error: errorText(cause) });
      } finally {
        piSyncInfoRequest = null;
      }
    })();
    return piSyncInfoRequest;
  }

  async function refreshStudioSettingsFromBackend(): Promise<void> {
    try {
      const backendSettings = await studioApi.getStudioSettings();
      studioSettings = backendSettings;
      studioSettingsBackendAvailable = true;

      const systemPrefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
      currentTheme = resolveThemeMode(studioSettings.theme, systemPrefersDark);
      defaultModelSelection = studioSettings.defaultModel;
      selectedPresetId = studioSettings.selectedAgentPresetId;
      toolDisplaySettings = effectiveToolDisplaySettings(studioSettings.toolDisplay);
      testModelAccepted = studioSettings.testModelAccepted;
      applyTheme(currentTheme);
      settingsDialog.setTheme(currentTheme);
      settingsDialog.setToolDisplay(toolDisplaySettings);
      settingsDialog.showTerminalSettings(studioSettings.terminal, { preserveDirty: true });
      scheduleRender();
    } catch (cause) {
      console.warn("刷新应用设置失败", cause);
    }
  }

  async function importFromPi(): Promise<void> {
    if (syncViewState.busy) return;
    const confirmed = await confirmDialog.confirm({
      title: "从 Pi 导入配置",
      body: "键相同时使用 Pi 的值。Pi Studio 独有的配置不会删除。凭证不会离开本机。",
      confirmText: "导入",
    });
    if (!confirmed || syncViewState.busy) return;
    updateSyncView({ busy: "import", error: "", result: null });
    try {
      await studioSettingsSaveQueue;
      const summary = await studioApi.importFromPi();
      updateSyncView({ result: { operation: "import", summary } });
      await Promise.all([
        refreshStudioSettingsFromBackend(),
        refreshAuthProviders(),
        ensureModelProviders(true),
        refreshPiSyncInfo(true),
      ]);
    } catch (cause) {
      updateSyncView({ error: errorText(cause) });
    } finally {
      updateSyncView({ busy: null });
    }
  }

  async function exportToPi(includeSessions: boolean): Promise<void> {
    if (syncViewState.busy) return;
    const sessionLine = includeSessions ? "\n会话记录也会复制到 Pi。" : "";
    const confirmed = await confirmDialog.confirm({
      title: "同步配置到 Pi",
      body: `键相同的 Pi 配置会被 Pi Studio 的值覆盖。Pi 独有的配置不会删除。凭证不会离开本机。${sessionLine}`,
      confirmText: "同步",
    });
    if (!confirmed || syncViewState.busy) return;
    updateSyncView({ busy: "export", error: "", result: null });
    try {
      await studioSettingsSaveQueue;
      const summary = await studioApi.exportToPi({ includeSessions });
      updateSyncView({ result: { operation: "export", summary } });
      await refreshPiSyncInfo(true);
    } catch (cause) {
      updateSyncView({ error: errorText(cause) });
    } finally {
      updateSyncView({ busy: null });
    }
  }

  async function saveTerminalSettings(input: TerminalSettings): Promise<void> {
    settingsDialog.setTerminalSaving(true);
    const terminal = normalizeTerminalSettings(input);
    const previousTerminal = studioSettings.terminal;
    try {
      await updateStudioSettings((current) => ({ ...current, terminal }));
      settingsDialog.showTerminalSettings(studioSettings.terminal);
    } catch (cause) {
      studioSettings = { ...studioSettings, terminal: previousTerminal };
      settingsDialog.showTerminalError(errorText(cause));
    } finally {
      settingsDialog.setTerminalSaving(false);
    }
  }

  async function browseTerminalExecutable(field: TerminalPathField): Promise<void> {
    try {
      const path = await studioApi.pickTerminalExecutable();
      if (!path) return;
      settingsDialog.setTerminalPath(field, path);
    } catch (cause) {
      settingsDialog.showTerminalError(errorText(cause));
    }
  }

  async function refreshUpdateStatus(): Promise<void> {
    try {
      applyUpdateStatus(await studioApi.getUpdateStatus());
    } catch (cause) {
      settingsDialog.showUpdateError(errorText(cause));
    }
  }

  function applyUpdateStatus(status: UpdateStatus): void {
    updateStatus = status;
    studioSettings = { ...studioSettings, updates: { prereleases: status.prereleases } };
    settingsDialog.renderUpdate(updateStatus);
  }

  async function checkForUpdates(): Promise<void> {
    settingsDialog.setUpdateBusy(true);
    settingsDialog.showUpdateError("");
    try {
      await studioApi.checkForUpdates();
    } catch (cause) {
      settingsDialog.showUpdateError(errorText(cause));
    } finally {
      settingsDialog.setUpdateBusy(false);
    }
  }

  async function saveUpdateSettings(settings: UpdateSettings): Promise<void> {
    const previous = updateStatus;
    const previousSettings = studioSettings;
    updateStatus = { ...updateStatus, ...settings };
    studioSettings = { ...studioSettings, updates: { prereleases: settings.prereleases } };
    settingsDialog.setUpdateBusy(true);
    settingsDialog.renderUpdate(updateStatus);
    try {
      await studioApi.saveUpdateSettings(settings);
      await refreshUpdateStatus();
    } catch (cause) {
      updateStatus = previous;
      studioSettings = previousSettings;
      settingsDialog.renderUpdate(updateStatus);
      settingsDialog.showUpdateError(errorText(cause));
    } finally {
      settingsDialog.setUpdateBusy(false);
    }
  }

  function openSettings(tab: SettingsTab = "appearance"): void {
    settingsDialog.setTheme(currentTheme);
    settingsDialog.open(tab);
    settingsDialog.showLoading();
    void refreshAuthProviders();
    void ensureAgentPresets(true);
    if (tab === "terminal") {
      settingsDialog.showTerminalSettings(studioSettings.terminal, { preserveDirty: true });
    }
    if (tab === "sync") void refreshPiSyncInfo();
    if (tab === "updates") void refreshUpdateStatus();
  }

  async function refreshAuthProviders(): Promise<void> {
    try {
      const providers = await studioApi.listAuthProviders();
      providerCache = providers;
      settingsDialog.showProviders(providers);
    } catch (cause) {
      settingsDialog.showListError(errorText(cause));
    }
  }

  async function startAuthLogin(providerId: string): Promise<void> {
    if (activeLogin) return;
    const provider = providerCache.find((item) => item.id === providerId);
    const loginId = crypto.randomUUID();
    activeLogin = { loginId, providerId };
    settingsDialog.showLoginWaiting(provider?.name ?? providerId);
    try {
      await studioApi.startAuthLogin(providerId, loginId);
    } catch (cause) {
      activeLogin = null;
      settingsDialog.showLoginError(errorText(cause));
    }
  }

  async function answerAuthPrompt(promptId: string, value: string): Promise<void> {
    try {
      await studioApi.answerAuthPrompt(promptId, value);
    } catch (cause) {
      settingsDialog.showLoginError(errorText(cause));
    }
  }

  async function cancelAuthLogin(): Promise<void> {
    if (!activeLogin) return;
    const loginId = activeLogin.loginId;
    activeLogin = null;
    try {
      await studioApi.cancelAuthLogin(loginId);
    } catch (cause) {
      console.warn("取消登录失败", cause);
    }
  }

  async function removeAuthCredential(providerId: string): Promise<void> {
    const provider = providerCache.find((item) => item.id === providerId);
    const confirmed = await confirmDialog.confirm({
      title: `移除 ${provider?.name ?? providerId} 的 API key`,
      body: "移除后，使用这个模型服务的会话将无法继续运行，直到重新配置。",
      confirmText: "移除",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await studioApi.removeAuthCredential(providerId);
      await refreshAuthProviders();
      void ensureModelProviders(true);
    } catch (cause) {
      settingsDialog.showListError(errorText(cause));
    }
  }

  try {
    store.subscribe(() => {
      attentionStore.reconcile(store.list());
      runClock.sync(store.list());
      scheduleRender();
    });
    attentionStore.subscribe(scheduleRender);
    conversationStore.subscribe(scheduleRender);
    onSessionChanged((info) => {
      const previous = store.list().find((item) => item.id === info.id);
      store.upsert(info);
      if (info.id === store.selectedId) attentionStore.markViewed(info.id);
      // Pi may have changed the workspace while it was running.
      if (info.id === store.selectedId && previous && isActive(previous.state) && !isActive(info.state)) {
        refreshRightSidebar();
      }
    });
    onSessionEvent((event) => conversationStore.ingest(event));
    onAuthPrompt((prompt) => {
      if (!activeLogin || prompt.loginId !== activeLogin.loginId) return;
      settingsDialog.showPrompt(prompt);
    });
    onAuthLoginResult((result) => {
      if (!activeLogin || result.loginId !== activeLogin.loginId) return;
      activeLogin = null;
      if (result.cancelled) return;
      if (result.success) {
        settingsDialog.exitLogin();
        void refreshAuthProviders();
        void ensureModelProviders(true);
        return;
      }
      settingsDialog.showLoginError(result.error || "配置失败");
    });
    const existingSessions = await studioApi.listSessions();
    store.replaceAll(existingSessions);
    const startupActive = startupSessions(existingSessions);
    const initialSessionId = startupActive[0]?.id ?? null;
    selectSession(initialSessionId);
    for (const session of startupActive) {
      if (session.id !== initialSessionId) void hydrateConversation(session.id);
    }
    render();
    void ensureModelProviders();
    void ensureAgentPresets();
  } catch (cause) {
    composer.showError(errorText(cause));
    render();
    throw cause;
  }
}

function readLegacyStudioSettings(): LegacyStudioSettingsValues {
  return {
    theme: readStorageValue(themeStorageKey),
    defaultModel: readStorageValue(modelSelectionStorageKey),
    selectedAgentPresetId: readStorageValue(agentPresetStorageKey),
    testModelAccepted: readStorageValue(testModelAcceptedStorageKey),
    toolDisplay: readStorageValue(toolDisplayStorageKey),
  };
}

function removeLegacyStudioSettings(): void {
  removeStorageValue(themeStorageKey);
  removeStorageValue(modelSelectionStorageKey);
  removeStorageValue(agentPresetStorageKey);
  removeStorageValue(testModelAcceptedStorageKey);
  removeStorageValue(toolDisplayStorageKey);
}

function readStorageValue(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeStorageValue(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {}
}

function applyTheme(theme: ThemeMode): void {
  document.documentElement.dataset.theme = theme;
  void studioApi.setWindowButtonsTheme(theme).catch((cause) => {
    console.warn("设置窗口按钮主题失败", cause);
  });
}
