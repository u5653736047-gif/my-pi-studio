import { onSessionChanged, studioApi } from "./api/studio";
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
import { errorText } from "./lib/errors";
import { isActive, SessionStore } from "./state/sessions";

export async function startApp(root: HTMLElement): Promise<void> {
  root.replaceChildren();

  const store = new SessionStore();
  const dialog = createSessionDialog({
    onPickProject: () => studioApi.pickProject(),
    onSubmit(input) {
      void createSession(input);
    },
  });
  const composer = createPromptComposer({
    onSend: sendPrompt,
    onStop: stopSession,
    onClose: closeSession,
  });
  let navigationRail!: NavigationRailView;
  const sessionList = createSessionList({
    onCreate: () => dialog.open(),
    onSelect(sessionId) {
      composer.clearError();
      store.select(sessionId);
    },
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
  });
  navigationRail.setSessionsExpanded(!sessionList.isCollapsed());

  const shell = document.createElement("div");
  shell.className = "app-shell";
  const workspace = document.createElement("main");
  workspace.className = "workspace";
  workspace.append(composer.element);
  shell.append(navigationRail.element, sessionList.element, workspace);
  root.append(shell, dialog.element);

  document.addEventListener("keydown", handleShortcut);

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
    sessionList.render(store.list(), store.selectedId);
    composer.render({
      canSend: selected?.state === "running",
      canStop: selected?.state === "busy",
      canClose: Boolean(selected && isActive(selected.state)),
      error: selected?.lastError ?? "",
    });
  }

  function handleShortcut(event: KeyboardEvent): void {
    if (!(event.ctrlKey || event.metaKey)) {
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
        name: input.name,
        projectPath: input.projectPath,
        allowDuplicate,
      });
      store.upsert(info);
      store.select(info.id);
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

  try {
    store.subscribe(scheduleRender);
    onSessionChanged((info) => store.upsert(info));
    const existingSessions = await studioApi.listSessions();
    store.replaceAll(existingSessions);
    store.select(store.list()[0]?.id ?? null);
    render();
  } catch (cause) {
    composer.showError(errorText(cause));
    render();
    throw cause;
  }
}
