import "./prompt-composer.css";

import { requiredElement } from "../../lib/dom";
import { errorText } from "../../lib/errors";

export type PromptComposerState = {
  canSend: boolean;
  canStop: boolean;
  canClose: boolean;
  error: string;
  placement: "center" | "bottom";
};

export type PromptComposerCallbacks = {
  onSend(message: string): Promise<void>;
  onStop(): Promise<void>;
  onClose(): Promise<void>;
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
  modelSelector?: HTMLElement;
};

export function createPromptComposer(
  callbacks: PromptComposerCallbacks,
  options: PromptComposerOptions = {},
): PromptComposerView {
  const element = document.createElement("form");
  element.id = "prompt-form";
  element.className = "composer";
  element.innerHTML = `
    <div class="composer-input-wrap">
      <textarea id="prompt-input" rows="2" placeholder="给 Pi 分配一个任务" disabled></textarea>
    </div>
    <div id="composer-error" class="composer-error hidden" role="alert"></div>
    <div class="composer-footer">
      <div class="composer-actions">
        <button id="stop-button" class="button danger subtle" type="button" disabled hidden>停止</button>
        <button id="close-session-button" class="button subtle" type="button" disabled hidden>关闭会话</button>
        <button id="send-button" class="button primary send-button" type="submit" disabled>发送</button>
      </div>
    </div>
  `;

  const input = requiredElement<HTMLTextAreaElement>(element, "#prompt-input");
  const error = requiredElement<HTMLDivElement>(element, "#composer-error");
  const sendButton = requiredElement<HTMLButtonElement>(element, "#send-button");
  const stopButton = requiredElement<HTMLButtonElement>(element, "#stop-button");
  const closeSessionButton = requiredElement<HTMLButtonElement>(element, "#close-session-button");
  if (options.modelSelector) sendButton.before(options.modelSelector);

  let externalError = "";
  let localError = "";

  element.addEventListener("submit", (event) => {
    event.preventDefault();
    void send();
  });

  input.addEventListener("input", resizeInput);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  });

  stopButton.addEventListener("click", () => {
    void runAction(callbacks.onStop);
  });

  closeSessionButton.addEventListener("click", () => {
    void runAction(callbacks.onClose);
  });

  async function send(): Promise<void> {
    const message = input.value.trim();
    if (!message) return;
    try {
      await callbacks.onSend(message);
      input.value = "";
      resizeInput();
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
    element.classList.toggle("composer-centered", state.placement === "center");
    input.disabled = !state.canSend;
    sendButton.disabled = !state.canSend;
    stopButton.disabled = !state.canStop;
    stopButton.hidden = !state.canStop;
    closeSessionButton.disabled = !state.canClose;
    closeSessionButton.hidden = !state.canClose;
    renderError();
  }

  function resizeInput(): void {
    input.style.height = "0px";
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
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
      resizeInput();
    },
    clearError: clearLocalError,
    showError: setLocalError,
    focusInput() {
      input.focus();
    },
  };
}
