import "./prompt-composer.css";

import { requiredElement } from "../../lib/dom";
import { errorText } from "../../lib/errors";

export type PromptComposerState = {
  canEdit: boolean;
  canSend: boolean;
  canStop: boolean;
  draftKey: string;
  error: string;
  placement: "center" | "bottom";
};

export type PromptComposerCallbacks = {
  onSend(message: string): Promise<boolean>;
  onStop(): Promise<void>;
};

export type PromptComposerView = {
  element: HTMLFormElement;
  render(state: PromptComposerState): void;
  clearMessage(): void;
  clearError(): void;
  showError(text: string): void;
  focusInput(): void;
};

export type PromptComposerOptions = {
  presetSelector?: HTMLElement;
  modelSelector?: HTMLElement;
  workspaceSelector?: HTMLElement;
};

export function createPromptComposer(
  callbacks: PromptComposerCallbacks,
  options: PromptComposerOptions = {},
): PromptComposerView {
  const element = document.createElement("form");
  element.id = "prompt-form";
  element.className = "composer";
  element.innerHTML = `
    <div class="composer-workspace" hidden></div>
    <div class="composer-input-wrap">
      <textarea id="prompt-input" rows="2" placeholder="给 Pi 分配一个任务" disabled></textarea>
    </div>
    <div id="composer-error" class="composer-error hidden" role="alert"></div>
    <div class="composer-footer">
      <span class="prompt-composer-hint">Enter 发送，Shift+Enter 换行</span>
      <div class="composer-actions">
        <button id="stop-button" class="button danger subtle" type="button" disabled hidden>停止</button>
        <button id="send-button" class="button primary send-button" type="submit" disabled>发送</button>
      </div>
    </div>
  `;

  const input = requiredElement<HTMLTextAreaElement>(element, "#prompt-input");
  const workspace = requiredElement<HTMLDivElement>(element, ".composer-workspace");
  const error = requiredElement<HTMLDivElement>(element, "#composer-error");
  const sendButton = requiredElement<HTMLButtonElement>(element, "#send-button");
  const stopButton = requiredElement<HTMLButtonElement>(element, "#stop-button");
  if (options.workspaceSelector) workspace.append(options.workspaceSelector);
  if (options.presetSelector) sendButton.before(options.presetSelector);
  if (options.modelSelector) sendButton.before(options.modelSelector);

  let externalError = "";
  let localError = "";
  let currentDraftKey = "";
  let currentCanSend = false;
  const drafts = new Map<string, string>();

  element.addEventListener("submit", (event) => {
    event.preventDefault();
    void send();
  });

  input.addEventListener("input", () => {
    resizeInput();
    updateSendButton();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  });

  stopButton.addEventListener("click", () => {
    void runAction(callbacks.onStop);
  });

  async function send(): Promise<void> {
    if (!currentCanSend) return;
    const message = input.value.trim();
    if (!message) return;
    try {
      const sent = await callbacks.onSend(message);
      if (sent) {
        input.value = "";
        drafts.delete(currentDraftKey);
        resizeInput();
        updateSendButton();
      }
      clearLocalError();
    } catch (cause) {
      setLocalError(errorText(cause));
    }
  }

  async function runAction(action: () => Promise<void>): Promise<void> {
    try {
      await action();
      clearLocalError();
    } catch (cause) {
      setLocalError(errorText(cause));
    }
  }

  function render(state: PromptComposerState): void {
    externalError = state.error;
    currentCanSend = state.canSend;
    if (state.draftKey !== currentDraftKey) {
      const previousDraftKey = currentDraftKey;
      const previousText = input.value;
      saveCurrentDraft();
      currentDraftKey = state.draftKey;
      const carryWelcomeDraft = previousDraftKey === "welcome" && currentDraftKey.startsWith("draft:");
      const carryWorkspaceDraft = previousDraftKey.startsWith("draft:") && currentDraftKey.startsWith("draft:");
      const carryDraft = (carryWelcomeDraft || carryWorkspaceDraft) && !drafts.has(currentDraftKey);
      input.value = drafts.get(currentDraftKey) ?? (carryDraft ? previousText : "");
      if (carryDraft) drafts.delete(previousDraftKey);
      resizeInput();
    }
    element.classList.toggle("composer-centered", state.placement === "center");
    workspace.hidden = state.placement !== "center";
    input.disabled = !state.canEdit;
    input.placeholder = state.canEdit && !state.canSend ? "运行完成后才能发送" : "给 Pi 分配一个任务";
    updateSendButton();
    stopButton.disabled = !state.canStop;
    stopButton.hidden = !state.canStop;
    renderError();
  }

  function updateSendButton(): void {
    sendButton.disabled = !currentCanSend || input.value.trim().length === 0;
  }

  function saveCurrentDraft(): void {
    if (!currentDraftKey) return;
    if (input.value) {
      drafts.set(currentDraftKey, input.value);
    } else {
      drafts.delete(currentDraftKey);
    }
  }

  function resizeInput(): void {
    input.style.height = "0px";
    input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
  }

  function setLocalError(text: string): void {
    localError = text;
    renderError();
  }

  function clearLocalError(): void {
    setLocalError("");
  }

  function renderError(): void {
    const text = localError || externalError;
    error.textContent = text;
    error.classList.toggle("hidden", text.length === 0);
  }

  return {
    element,
    render,
    clearMessage() {
      input.value = "";
      drafts.delete(currentDraftKey);
      resizeInput();
      updateSendButton();
    },
    clearError: clearLocalError,
    showError: setLocalError,
    focusInput() {
      input.focus();
    },
  };
}
