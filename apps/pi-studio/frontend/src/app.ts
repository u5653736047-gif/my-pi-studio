import { onAuthLoginResult, onAuthPrompt, onSessionChanged, onSessionEvent, studioApi } from "./api/studio";
import { createConfirmDialog } from "./components/confirm-dialog/confirm-dialog";
import { createConversationView } from "./components/conversation-view/conversation-view";
import {
  createNavigationRail,
  type NavigationRailView,
} from "./components/navigation-rail/navigation-rail";
import { createModelSelector } from "./components/model-selector/model-selector";
import { createPromptComposer } from "./components/prompt-composer/prompt-composer";
import { createSessionList } from "./components/session-list/session-list";
import { createSettingsDialog, type SettingsTab } from "./components/settings-dialog/settings-dialog";
import { createSetupBanner } from "./components/setup-banner/setup-banner";
import { errorText } from "./lib/errors";
import type { AuthProvider } from "./models/auth";
import type { ModelProvider, ModelSelection } from "./models/model";
import { AttentionStore } from "./state/attention";
import { ConversationStore } from "./state/conversation";
import { isActive, newSessionWorkspacePath, SessionStore, sessionWorkspaceKey } from "./state/sessions";
import { resolveThemeMode, themeStorageKey, type ThemeMode } from "./state/theme";

const modelSelectionStorageKey = "pi-studio.model-selection";
const testModelAcceptedStorageKey = "pi-studio.test-model-accepted";

type WorkspaceMode = "no-session" | "draft" | "conversation";

export async function startApp(root: HTMLElement): Promise<void> {
  let currentTheme = readStoredTheme();
  applyTheme(currentTheme);
  root.replaceChildren();

  const store = new SessionStore();
  const attentionStore = new AttentionStore();
  let modelProviders: ModelProvider[] = [];
  let modelProvidersLoading = false;
  let modelProvidersError = "";
  let modelProvidersRequested = false;
  let modelProvidersRequest: Promise<void> | null = null;
  let defaultModelSelection = readStoredModelSelection();
  const conversationStore = new ConversationStore();
  const hydratedConversations = new Set<string>();
  const hydratingConversations = new Set<string>();
  const conversationErrors = new Map<string, string>();
  const settingsDialog = createSettingsDialog({
    onThemeChange(theme) {
      currentTheme = theme;
      applyTheme(theme);
      writeStoredTheme(theme);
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
  });
  settingsDialog.setTheme(currentTheme);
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
  const composer = createPromptComposer({
    onSend: sendPrompt,
    onStop: stopSession,
  }, {
    modelSelector: modelSelector.element,
  });
  const conversationView = createConversationView({
    onRetry(sessionId) {
      void hydrateConversation(sessionId);
    },
  });
  const confirmDialog = createConfirmDialog();
  const setupBanner = createSetupBanner({
    onConfigure() {
      openSettings("models");
    },
    onUseTestModel() {
      writeTestModelAccepted(true);
      scheduleRender();
    },
  });
  let navigationRail!: NavigationRailView;
  const sessionList = createSessionList({
    onCreate: createDefaultSession,
    onCreateInWorkspace: createSessionInWorkspace,
    onSelect: selectSession,
    onCollapseChange(collapsed) {
      navigationRail.setSessionsExpanded(!collapsed);
      if (collapsed) navigationRail.focusSessions();
    },
  });
  navigationRail = createNavigationRail({
    onToggleSessions: () => sessionList.toggleCollapsed(),
    onFocusSearch: () => sessionList.focusSearch(),
    onPickWorkspace: () => {
      void pickWorkspace();
    },
    onCreateSession: createDefaultSession,
    onOpenSettings: () => openSettings("appearance"),
  });
  navigationRail.setSessionsExpanded(!sessionList.isCollapsed());

  const shell = document.createElement("div");
  shell.className = "app-shell";
  const workspace = document.createElement("main");
  workspace.className = "workspace";
  workspace.append(conversationView.element, setupBanner.element, composer.element);
  shell.append(navigationRail.element, sessionList.element, workspace);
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
    sessionList.render(store.list(), store.selectedId, (session) =>
      attentionStore.attentionFor(session, session.id === store.selectedId),
    );
    setupBanner.element.hidden = !shouldShowSetupBanner(mode);
    conversationView.render({
      session: selected,
      entries: selected ? conversationStore.entries(selected.id) : [],
      loading: selected ? hydratingConversations.has(selected.id) : false,
      error: selected ? conversationErrors.get(selected.id) ?? "" : "",
    });
    composer.render({
      placement: mode === "conversation" ? "bottom" : "center",
      workspacePath: draft?.projectPath ?? selected?.projectPath ?? "",
      canEdit: !creatingSession && (!selected || isActive(selected.state)),
      canSend: !creatingSession && (!selected || selected.state === "running" || selected.state === "error"),
      canStop: selected?.state === "busy",
      draftKey: draft ? `draft:${sessionWorkspaceKey(draft.projectPath)}` : selected ? `session:${selected.id}` : "welcome",
      error: "",
    });
    modelSelector.render({
      providers: modelProviders,
      selection: currentModelSelection(),
      loading: modelProvidersLoading,
      error: modelProvidersError,
      enabled: true,
    });
  }

  function selectSession(sessionId: string | null): void {
    composer.clearError();
    if (sessionId) draft = null;
    store.select(sessionId);
    if (sessionId) {
      attentionStore.markViewed(sessionId);
      void hydrateConversation(sessionId);
    }
  }

  function shouldShowSetupBanner(mode: WorkspaceMode): boolean {
    if (mode === "conversation") return false;
    if (readTestModelAccepted()) return false;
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
    draft = { projectPath };
    store.select(null);
    composer.clearError();
    render();
    composer.focusInput();
  }

  async function sendPrompt(message: string): Promise<boolean> {
    if (!draft) {
      const sessionId = store.selectedId;
      if (sessionId) {
        await studioApi.sendPrompt(sessionId, message);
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
      const info = await studioApi.createSession({
        projectPath: pending.projectPath,
        allowDuplicate: true,
        providerId: defaultModelSelection?.providerId,
        modelId: defaultModelSelection?.modelId,
        thinkingLevel: defaultModelSelection?.thinkingLevel,
      });
      draft = null;
      store.upsert(info);
      selectSession(info.id);
      await studioApi.sendPrompt(info.id, message);
      return true;
    } finally {
      creatingSession = false;
      render();
    }
  }

  async function stopSession(): Promise<void> {
    const sessionId = store.selectedId;
    if (!sessionId) return;
    await studioApi.stopSession(sessionId);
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
    writeStoredModelSelection(selection);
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
      writeStoredModelSelection(null);
      return;
    }
    if (model.thinkingLevels.includes(defaultModelSelection.thinkingLevel)) return;
    defaultModelSelection = {
      ...defaultModelSelection,
      thinkingLevel: model.thinkingLevels.includes("medium") ? "medium" : model.thinkingLevels[0] ?? "medium",
    };
    writeStoredModelSelection(defaultModelSelection);
  }

  function openSettings(tab: SettingsTab = "appearance"): void {
    settingsDialog.setTheme(currentTheme);
    settingsDialog.open(tab);
    settingsDialog.showLoading();
    void refreshAuthProviders();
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
      scheduleRender();
    });
    attentionStore.subscribe(scheduleRender);
    conversationStore.subscribe(scheduleRender);
    onSessionChanged((info) => {
      store.upsert(info);
      if (info.id === store.selectedId) attentionStore.markViewed(info.id);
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
    selectSession(store.list()[0]?.id ?? null);
    render();
    void ensureModelProviders();
  } catch (cause) {
    composer.showError(errorText(cause));
    render();
    throw cause;
  }
}

function readStoredModelSelection(): ModelSelection | null {
  try {
    const raw = window.localStorage.getItem(modelSelectionStorageKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as Record<string, unknown>;
    const providerId = typeof value.providerId === "string" ? value.providerId.trim() : "";
    const modelId = typeof value.modelId === "string" ? value.modelId.trim() : "";
    const thinkingLevel = typeof value.thinkingLevel === "string" ? value.thinkingLevel.trim() : "";
    if (!providerId || !modelId || !thinkingLevel) return null;
    return { providerId, modelId, thinkingLevel };
  } catch {
    return null;
  }
}

function writeStoredModelSelection(selection: ModelSelection | null): void {
  try {
    if (selection) {
      window.localStorage.setItem(modelSelectionStorageKey, JSON.stringify(selection));
    } else {
      window.localStorage.removeItem(modelSelectionStorageKey);
    }
  } catch {}
}

function readTestModelAccepted(): boolean {
  try {
    return window.localStorage.getItem(testModelAcceptedStorageKey) === "1";
  } catch {
    return false;
  }
}

function writeTestModelAccepted(accepted: boolean): void {
  try {
    if (accepted) {
      window.localStorage.setItem(testModelAcceptedStorageKey, "1");
    } else {
      window.localStorage.removeItem(testModelAcceptedStorageKey);
    }
  } catch {}
}

function readStoredTheme(): ThemeMode {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(themeStorageKey);
  } catch {}
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  return resolveThemeMode(raw, prefersDark);
}

function writeStoredTheme(theme: ThemeMode): void {
  try {
    window.localStorage.setItem(themeStorageKey, theme);
  } catch {}
}

function applyTheme(theme: ThemeMode): void {
  document.documentElement.dataset.theme = theme;
}
