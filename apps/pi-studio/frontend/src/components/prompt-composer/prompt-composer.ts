import "./prompt-composer.css";

import { requiredElement } from "../../lib/dom";
import { errorText } from "../../lib/errors";
import type { PromptAttachment } from "../../models/prompt-attachment";
import { mergePromptAttachments } from "../../state/prompt-attachments";
import { createIcon } from "../icon/icon";

export type PromptComposerState = {
  canEdit: boolean;
  canSend: boolean;
  canStop: boolean;
  draftKey: string;
  error: string;
  placement: "center" | "bottom";
};

export type PromptComposerCallbacks = {
  onSend(message: string, attachments: PromptAttachment[]): Promise<boolean>;
  onStop(): Promise<void>;
  onPickFiles(): Promise<PromptAttachment[]>;
  onPickFolders(): Promise<PromptAttachment[]>;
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
    <div class="prompt-composer-attachments" hidden></div>
    <div class="composer-input-wrap">
      <textarea id="prompt-input" rows="2" placeholder="给 Pi 分配一个任务" disabled></textarea>
    </div>
    <div id="composer-error" class="composer-error hidden" role="alert"></div>
    <div class="composer-footer">
      <div class="prompt-composer-attachment-picker">
        <button class="button subtle prompt-composer-attachment-trigger" type="button" data-attachment-trigger aria-haspopup="menu" aria-expanded="false" aria-label="添加文件或文件夹" title="添加文件或文件夹">
          <span class="prompt-composer-attachment-trigger-icon" aria-hidden="true"></span>
        </button>
        <div class="prompt-composer-attachment-menu" data-attachment-menu data-dropdown-menu role="menu" aria-label="添加附件" aria-hidden="true" inert>
          <div class="prompt-composer-attachment-menu-clip" data-dropdown-clip>
            <div class="prompt-composer-attachment-menu-inner" data-dropdown-inner>
              <button class="prompt-composer-attachment-menu-item" type="button" data-pick-files role="menuitem">
                <span class="prompt-composer-attachment-menu-icon" aria-hidden="true" data-file-icon></span>
                <span>添加文件</span>
              </button>
              <button class="prompt-composer-attachment-menu-item" type="button" data-pick-folders role="menuitem">
                <span class="prompt-composer-attachment-menu-icon" aria-hidden="true" data-folder-icon></span>
                <span>添加文件夹</span>
              </button>
            </div>
          </div>
        </div>
      </div>
      <div class="composer-actions">
        <button id="stop-button" class="button danger subtle" type="button" disabled hidden>停止</button>
        <button id="send-button" class="button primary send-button" type="submit" disabled>发送</button>
      </div>
    </div>
  `;

  const input = requiredElement<HTMLTextAreaElement>(element, "#prompt-input");
  const workspace = requiredElement<HTMLDivElement>(element, ".composer-workspace");
  const attachmentList = requiredElement<HTMLDivElement>(element, ".prompt-composer-attachments");
  const error = requiredElement<HTMLDivElement>(element, "#composer-error");
  const sendButton = requiredElement<HTMLButtonElement>(element, "#send-button");
  const stopButton = requiredElement<HTMLButtonElement>(element, "#stop-button");
  const attachmentPicker = requiredElement<HTMLDivElement>(element, ".prompt-composer-attachment-picker");
  const attachmentTrigger = requiredElement<HTMLButtonElement>(element, "[data-attachment-trigger]");
  const attachmentMenu = requiredElement<HTMLDivElement>(element, "[data-attachment-menu]");
  const pickFilesButton = requiredElement<HTMLButtonElement>(element, "[data-pick-files]");
  const pickFoldersButton = requiredElement<HTMLButtonElement>(element, "[data-pick-folders]");
  if (options.workspaceSelector) workspace.append(options.workspaceSelector);
  if (options.presetSelector) sendButton.before(options.presetSelector);
  if (options.modelSelector) sendButton.before(options.modelSelector);

  requiredElement(element, ".prompt-composer-attachment-trigger-icon").append(createIcon("plus"));
  requiredElement(element, "[data-file-icon]").append(createIcon("file"));
  requiredElement(element, "[data-folder-icon]").append(createIcon("folder"));

  let externalError = "";
  let localError = "";
  let currentDraftKey = "";
  let currentCanEdit = false;
  let currentCanSend = false;
  let attachmentMenuOpen = false;
  const drafts = new Map<string, string>();
  const attachmentDrafts = new Map<string, PromptAttachment[]>();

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

  attachmentTrigger.addEventListener("click", () => {
    if (attachmentMenuOpen) closeAttachmentMenu();
    else openAttachmentMenu();
  });
  pickFilesButton.addEventListener("click", () => {
    closeAttachmentMenu();
    void pickAttachments(callbacks.onPickFiles);
  });
  pickFoldersButton.addEventListener("click", () => {
    closeAttachmentMenu();
    void pickAttachments(callbacks.onPickFolders);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!attachmentMenuOpen) return;
    if (event.target instanceof Node && attachmentPicker.contains(event.target)) return;
    closeAttachmentMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (!attachmentMenuOpen || event.key !== "Escape") return;
    event.stopPropagation();
    closeAttachmentMenu();
    attachmentTrigger.focus();
  });
  attachmentMenu.addEventListener("keydown", (event) => {
    if (!attachmentMenuOpen) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = [pickFilesButton, pickFoldersButton];
    const current = buttons.findIndex((button) => button === document.activeElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const next = current < 0 ? (delta > 0 ? 0 : buttons.length - 1) : (current + delta + buttons.length) % buttons.length;
    buttons[next]?.focus();
  });

  async function send(): Promise<void> {
    if (!currentCanSend) return;
    const message = input.value.trim();
    if (!message) return;
    const draftKey = currentDraftKey;
    const promptAttachments = currentAttachments();
    try {
      const sent = await callbacks.onSend(message, promptAttachments);
      if (sent) {
        input.value = "";
        drafts.delete(draftKey);
        attachmentDrafts.delete(draftKey);
        resizeInput();
        renderAttachments();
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

  async function pickAttachments(pick: () => Promise<PromptAttachment[]>): Promise<void> {
    const draftKey = currentDraftKey || "welcome";
    try {
      const picked = await pick();
      if (picked.length === 0) return;
      addAttachments(draftKey, picked);
      clearLocalError();
    } catch (cause) {
      setLocalError(errorText(cause));
    }
  }

  function addAttachments(draftKey: string, picked: PromptAttachment[]): void {
    const merged = mergePromptAttachments(attachmentDrafts.get(draftKey) ?? [], picked);
    attachmentDrafts.set(draftKey, merged);
    if (draftKey === currentDraftKey) renderAttachments();
  }

  function removeAttachment(id: string): void {
    const next = currentAttachments().filter((attachment) => attachment.id !== id);
    if (next.length > 0) {
      attachmentDrafts.set(currentDraftKey, next);
    } else {
      attachmentDrafts.delete(currentDraftKey);
    }
    renderAttachments();
    input.focus();
  }

  function currentAttachments(): PromptAttachment[] {
    return attachmentDrafts.get(currentDraftKey) ?? [];
  }

  function renderAttachments(): void {
    const items = currentAttachments();
    attachmentList.hidden = items.length === 0;
    attachmentList.replaceChildren();
    for (const attachment of items) {
      attachmentList.append(createAttachmentChip(attachment));
    }
  }

  function createAttachmentChip(attachment: PromptAttachment): HTMLSpanElement {
    const chip = document.createElement("span");
    chip.className = "prompt-composer-attachment-chip";
    chip.title = attachment.path;

    const icon = document.createElement("span");
    icon.className = "prompt-composer-attachment-chip-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.append(createIcon(attachment.kind === "file" ? "file" : "folder"));

    const name = document.createElement("span");
    name.className = "prompt-composer-attachment-chip-name";
    name.textContent = attachment.name;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "prompt-composer-attachment-remove";
    remove.setAttribute("aria-label", `移除 ${attachment.name}`);
    remove.title = "移除";
    remove.disabled = !currentCanEdit;
    remove.append(createIcon("x"));
    remove.addEventListener("click", () => removeAttachment(attachment.id));

    chip.append(icon, name, remove);
    return chip;
  }

  function openAttachmentMenu(): void {
    if (attachmentTrigger.disabled) return;
    attachmentMenuOpen = true;
    drawAttachmentMenu();
    requestAnimationFrame(() => {
      if (attachmentMenuOpen) pickFilesButton.focus();
    });
  }

  function closeAttachmentMenu(): void {
    if (!attachmentMenuOpen) return;
    attachmentMenuOpen = false;
    drawAttachmentMenu();
  }

  function drawAttachmentMenu(): void {
    attachmentMenu.dataset.dropdownOpen = attachmentMenuOpen ? "true" : "false";
    attachmentMenu.toggleAttribute("inert", !attachmentMenuOpen);
    attachmentMenu.setAttribute("aria-hidden", attachmentMenuOpen ? "false" : "true");
    attachmentTrigger.setAttribute("aria-expanded", attachmentMenuOpen ? "true" : "false");
  }

  function render(state: PromptComposerState): void {
    externalError = state.error;
    currentCanSend = state.canSend;
    currentCanEdit = state.canEdit;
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
      if ((carryWelcomeDraft || carryWorkspaceDraft) && !attachmentDrafts.has(currentDraftKey)) {
        const carriedAttachments = attachmentDrafts.get(previousDraftKey);
        if (carriedAttachments) {
          attachmentDrafts.set(currentDraftKey, carriedAttachments);
          attachmentDrafts.delete(previousDraftKey);
        }
      }
      resizeInput();
    }
    renderAttachments();
    element.classList.toggle("composer-centered", state.placement === "center");
    workspace.hidden = state.placement !== "center";
    input.disabled = !state.canEdit;
    input.placeholder = state.canEdit && !state.canSend ? "运行完成后才能发送" : "给 Pi 分配一个任务";
    attachmentTrigger.disabled = !state.canEdit;
    if (!state.canEdit) closeAttachmentMenu();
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
