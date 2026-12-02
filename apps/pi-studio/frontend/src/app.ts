import { onAuthLoginResult, onAuthPrompt, onSessionChanged, onSessionEvent, studioApi } from "./api/studio";
import { createConversationView } from "./components/conversation-view/conversation-view";
import {
  createSessionDialog,
  type CreateSessionFormInput,
} from "./components/create-session-dialog/create-session-dialog";
import {
  createNavigationRail,
  type NavigationRailView,
} from "./components/navigation-rail/navigation-rail";
import { createPromptComposer } from "./components/prompt-composer/prompt-composer";
import { createSessionList } from "./components/session-list/session-list";
import { createSettingsDialog } from "./components/settings-dialog/settings-dialog";
import { errorText } from "./lib/errors";
import type { AuthProvider } from "./models/auth";
import { ConversationStore } from "./state/conversation";
import { isActive, SessionStore } from "./state/sessions";

export async function startApp(root: HTMLElement): Promise<void> {
  root.replaceChildren();

  const store = new SessionStore();
  const conversationStore = new ConversationStore();
  const hydratedConversations = new Set<string>();
  const dialog = createSessionDialog({
    onPickProject: () => studioApi.pickProject(),
    onSubmit(input) {
      void createSession(input);
    },
  });
  const settingsDialog = createSettingsDialog({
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
  const composer = createPromptComposer({
    onSend: sendPrompt,
    onStop: stopSession,
    onClose: closeSession,
  });
  const conversationView = createConversationView();
  let navigationRail!: NavigationRailView;
  const sessionList = createSessionList({
    onCreate: () => dialog.open(),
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
    onCreateSession: () => dialog.open(),
    onOpenSettings: openSettings,
  });
  navigationRail.setSessionsExpanded(!sessionList.isCollapsed());

  const shell = document.createElement("div");
  shell.className = "app-shell";
  const workspace = document.createElement("main");
  workspace.className = "workspace";
  workspace.append(conversationView.element, composer.element);
  shell.append(navigationRail.element, sessionList.element, workspace);
  root.append(shell, dialog.element, settingsDialog.element);

  document.addEventListener("keydown", handleShortcut);

  let activeLogin: { loginId: string; providerId: string } | null = null;
  let providerCache: AuthProvider[] = [];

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
    const isEmptySession = !selected || !selected.hasUserMessages;
    workspace.classList.toggle("workspace-empty", isEmptySession);
    sessionList.render(store.list(), store.selectedId);
    conversationView.render({
      session: selected,
      entries: selected ? conversationStore.entries(selected.id) : [],
    });
    composer.render({
      placement: isEmptySession ? "center" : "bottom",
      canSend: selected?.state === "running",
      canStop: selected?.state === "busy",
      canClose: Boolean(selected && isActive(selected.state)),
      error: selected?.lastError ?? "",
    });
  }

  function selectSession(sessionId: string | null): void {
    composer.clearError();
    store.select(sessionId);
    if (sessionId) void hydrateConversation(sessionId);
  }

  async function hydrateConversation(sessionId: string): Promise<void> {
    if (hydratedConversations.has(sessionId)) return;
    hydratedConversations.add(sessionId);
    try {
      const events = await studioApi.sessionEvents(sessionId);
      conversationStore.replaceEvents(sessionId, events);
    } catch (cause) {
      hydratedConversations.delete(sessionId);
      if (store.selectedId === sessionId) composer.showError(errorText(cause));
    }
  }

  function handleShortcut(event: KeyboardEvent): void {
    if (!(event.ctrlKey || event.metaKey)) {
      if (event.key === "Escape" && settingsDialog.isOpen) {
        settingsDialog.close();
        return;
      }
      if (event.key === "Escape" && dialog.isOpen) dialog.close();
      return;
    }
    const key = event.key.toLowerCase();
    if (key === "n") {
      event.preventDefault();
      dialog.open();
    }
    if (key === "k") {
      event.preventDefault();
      sessionList.focusSearch();
    }
    if (key === "b") {
      event.preventDefault();
      sessionList.toggleCollapsed();
    }
    if (key === "l" && store.selected?.state === "running") {
      event.preventDefault();
      composer.focusInput();
    }
  }

  async function pickWorkspace(): Promise<void> {
    try {
      const projectPath = await studioApi.pickProject();
      if (!projectPath) return;
      dialog.open(projectPath);
    } catch (cause) {
      composer.showError(errorText(cause));
    }
  }

  async function createSession(input: CreateSessionFormInput): Promise<void> {
    try {
      const duplicates = await studioApi.projectSessions(input.projectPath);
      let allowDuplicate = false;
      if (duplicates.length > 0) {
        allowDuplicate = window.confirm(`这个项目已经有 ${duplicates.length} 个正在运行的会话。继续创建吗？`);
        if (!allowDuplicate) return;
      }
      const info = await studioApi.createSession({
        projectPath: input.projectPath,
        allowDuplicate,
      });
      store.upsert(info);
      selectSession(info.id);
      dialog.close();
      dialog.reset();
      composer.clearMessage();
      composer.clearError();
      render();
      composer.focusInput();
    } catch (cause) {
      dialog.showError(errorText(cause));
    }
  }

  async function sendPrompt(message: string): Promise<void> {
    const sessionId = store.selectedId;
    if (!sessionId) return;
    await studioApi.sendPrompt(sessionId, message);
  }

  async function stopSession(): Promise<void> {
    const sessionId = store.selectedId;
    if (!sessionId) return;
    await studioApi.stopSession(sessionId);
  }

  async function closeSession(): Promise<void> {
    const sessionId = store.selectedId;
    if (!sessionId) return;
    if (!window.confirm("关闭这个会话吗？Pi 进程会停止。")) return;
    await studioApi.closeSession(sessionId);
  }

  function openSettings(): void {
    settingsDialog.open();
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
    if (!window.confirm(`移除 ${provider?.name ?? providerId} 的 API key 吗？`)) return;
    try {
      await studioApi.removeAuthCredential(providerId);
      await refreshAuthProviders();
    } catch (cause) {
      settingsDialog.showListError(errorText(cause));
    }
  }

  try {
    store.subscribe(scheduleRender);
    conversationStore.subscribe(scheduleRender);
    onSessionChanged((info) => store.upsert(info));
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
        return;
      }
      settingsDialog.showLoginError(result.error || "配置失败");
    });
    const existingSessions = await studioApi.listSessions();
    store.replaceAll(existingSessions);
    selectSession(store.list()[0]?.id ?? null);
    render();
  } catch (cause) {
    composer.showError(errorText(cause));
    render();
    throw cause;
  }
}
