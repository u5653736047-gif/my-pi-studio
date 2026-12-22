import "./prompt-composer.css";

import { requiredElement } from "../../lib/dom";
import { errorText } from "../../lib/errors";
import { isImageFile, readPromptImage } from "../../lib/paste-image";
import type { PromptAttachment } from "../../models/prompt-attachment";
import type { PromptImage } from "../../models/prompt-image";
import type { PromptReference } from "../../models/prompt-reference";
import { mergePromptAttachments } from "../../state/prompt-attachments";
import {
  canAddReferences,
  maxTotalReferenceBytes,
  mergePromptReferences,
  referenceFileName,
  referenceLabel,
  referenceTotalBytes,
} from "../../state/prompt-references";
import {
  filterSlashCommands,
  findSlashCommandQuery,
  removeSlashCommand,
  type AppSlashCommandId,
  type SlashCommand,
  type SlashCommandQuery,
} from "../../state/slash-commands";
import { createIcon, createStopIcon } from "../icon/icon";
import {
  addPromptImage,
  canAddPromptImage,
  formatImageSize,
  maxPromptImages,
  removePromptImage,
} from "../../state/prompt-images";

export type PromptComposerState = {
  canEdit: boolean;
  canSend: boolean;
  canStop: boolean;
  draftKey: string;
  error: string;
  placement: "center" | "bottom";
  slashCommands: readonly SlashCommand[];
  /** 输入框为空时的提示文案；未提供时沿用默认提示。 */
  placeholder?: string;
};

export type PromptComposerCallbacks = {
  onSend(
    message: string,
    attachments: PromptAttachment[],
    references: PromptReference[],
    images: PromptImage[],
  ): Promise<boolean>;
  onStop(): Promise<void>;
  onPickFiles(): Promise<PromptAttachment[]>;
  onPickFolders(): Promise<PromptAttachment[]>;
  onCommand(command: AppSlashCommandId): Promise<void>;
  /** Opens the file a reference card points at. */
  onOpenReference(reference: PromptReference): void;
};

export type PromptComposerView = {
  element: HTMLFormElement;
  render(state: PromptComposerState): void;
  clearMessage(): void;
  clearError(): void;
  showError(text: string): void;
  focusInput(): void;
  /** Adds attachments that are already known, such as files picked in the right sidebar. */
  addPathAttachments(attachments: PromptAttachment[]): void;
  /** Adds references picked in the right sidebar. False when the message
   * would pass the total reference limit. */
  addReferences(references: PromptReference[]): boolean;
  /** Replaces the input text and focuses the input. */
  setMessage(text: string): void;
};

export type PromptComposerOptions = {
  presetSelector?: HTMLElement;
  modelSelector?: HTMLElement;
  contextIndicator?: HTMLElement;
  workspaceSelector?: HTMLElement;
};

type SlashMenuState =
  | { status: "closed" }
  | { status: "suppressed" }
  | {
      status: "open";
      query: SlashCommandQuery;
      matches: SlashCommand[];
      selectedIndex: number;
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
    <div class="prompt-composer-images" hidden></div>
    <div class="prompt-composer-attachments" hidden></div>
    <div class="prompt-composer-references" hidden></div>
    <div class="composer-input-wrap">
      <div class="prompt-composer-slash-menu" data-slash-menu hidden>
        <div class="prompt-composer-slash-header">
          <span>命令</span>
          <span>Enter 或 Tab 执行，Esc 关闭</span>
        </div>
        <div class="prompt-composer-slash-items" data-slash-items id="prompt-slash-options" role="listbox" aria-label="命令"></div>
      </div>
      <textarea id="prompt-input" rows="2" placeholder="给 Pi 分配一个任务" aria-autocomplete="list" aria-haspopup="listbox" aria-controls="prompt-slash-options" aria-expanded="false" disabled></textarea>
    </div>
    <div id="composer-error" class="composer-error hidden" role="alert"></div>
    <div class="composer-footer">
      <div class="prompt-composer-attachment-picker">
        <button class="composer-round-button composer-attach-button" type="button" data-attachment-trigger aria-haspopup="menu" aria-expanded="false" aria-label="添加文件或文件夹" title="添加文件或文件夹">
          <span class="composer-button-icon" data-attachment-icon aria-hidden="true"></span>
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
        <button id="send-button" class="composer-round-button composer-send-button" type="submit" aria-label="发送" title="发送" disabled>
          <span class="composer-button-icon" data-send-icon aria-hidden="true"></span>
        </button>
      </div>
    </div>
  `;

  const input = requiredElement<HTMLTextAreaElement>(element, "#prompt-input");
  const inputWrap = requiredElement<HTMLDivElement>(element, ".composer-input-wrap");
  const workspace = requiredElement<HTMLDivElement>(element, ".composer-workspace");
  const imageList = requiredElement<HTMLDivElement>(element, ".prompt-composer-images");
  const attachmentList = requiredElement<HTMLDivElement>(element, ".prompt-composer-attachments");
  const referenceList = requiredElement<HTMLDivElement>(element, ".prompt-composer-references");
  const error = requiredElement<HTMLDivElement>(element, "#composer-error");
  const sendButton = requiredElement<HTMLButtonElement>(element, "#send-button");
  const sendIcon = requiredElement<HTMLSpanElement>(element, "[data-send-icon]");
  const attachmentPicker = requiredElement<HTMLDivElement>(element, ".prompt-composer-attachment-picker");
  const attachmentTrigger = requiredElement<HTMLButtonElement>(element, "[data-attachment-trigger]");
  const attachmentMenu = requiredElement<HTMLDivElement>(element, "[data-attachment-menu]");
  const pickFilesButton = requiredElement<HTMLButtonElement>(element, "[data-pick-files]");
  const pickFoldersButton = requiredElement<HTMLButtonElement>(element, "[data-pick-folders]");
  const slashMenu = requiredElement<HTMLDivElement>(element, "[data-slash-menu]");
  const slashItems = requiredElement<HTMLDivElement>(element, "[data-slash-items]");
  if (options.workspaceSelector) workspace.append(options.workspaceSelector);
  if (options.presetSelector) sendButton.before(options.presetSelector);
  if (options.modelSelector) sendButton.before(options.modelSelector);
  if (options.contextIndicator) sendButton.before(options.contextIndicator);

  requiredElement(element, "[data-attachment-icon]").append(createIcon("plus"));
  requiredElement(element, "[data-file-icon]").append(createIcon("file"));
  requiredElement(element, "[data-folder-icon]").append(createIcon("folder"));
  setSendMode("send");
  sendButton.disabled = true;

  let externalError = "";
  let localError = "";
  let currentDraftKey = "";
  let currentCanEdit = false;
  let currentCanSend = false;
  let currentCanStop = false;
  let currentSlashCommands: readonly SlashCommand[] = [];
  let attachmentMenuOpen = false;
  let slashMenuState: SlashMenuState = { status: "closed" };
  const drafts = new Map<string, string>();
  const attachmentDrafts = new Map<string, PromptAttachment[]>();
  const referenceDrafts = new Map<string, PromptReference[]>();
  const imageDrafts = new Map<string, PromptImage[]>();
  let renderedImagesKey = "";

  element.addEventListener("submit", (event) => {
    event.preventDefault();
    if (currentCanStop) {
      void runAction(callbacks.onStop);
      return;
    }
    void send();
  });

  input.addEventListener("input", () => {
    if (slashMenuState.status === "suppressed") slashMenuState = { status: "closed" };
    resizeInput();
    updateSendButton();
    updateSlashMenu();
  });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const plainKey = !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
    if (slashMenuState.status === "open" && plainKey) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        moveSlashSelection(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        suppressSlashMenu();
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        acceptSlashCommand();
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  });
  input.addEventListener("keyup", (event) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
      updateSlashMenu();
    }
  });
  input.addEventListener("click", () => {
    updateSlashMenu();
  });
  input.addEventListener("blur", () => {
    closeSlashMenu();
  });
  document.addEventListener("pointerdown", (event) => {
    if (slashMenuState.status !== "open") return;
    if (event.target instanceof Node && inputWrap.contains(event.target)) return;
    closeSlashMenu();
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
    const promptReferences = currentReferences();
    const promptImages = currentImages();
    if (!message && promptReferences.length === 0 && promptImages.length === 0) return;
    const draftKey = currentDraftKey;
    const promptAttachments = currentAttachments();
    closeSlashMenu();
    try {
      const sent = await callbacks.onSend(message, promptAttachments, promptReferences, promptImages);
      if (sent) {
        input.value = "";
        drafts.delete(draftKey);
        attachmentDrafts.delete(draftKey);
        referenceDrafts.delete(draftKey);
        imageDrafts.delete(draftKey);
        resizeInput();
        renderImages();
        renderAttachments();
        renderReferences();
        updateSendButton();
        closeSlashMenu();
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

  function currentReferences(): PromptReference[] {
    return referenceDrafts.get(currentDraftKey) ?? [];
  }

  function currentImages(): PromptImage[] {
    return imageDrafts.get(currentDraftKey) ?? [];
  }

  function setImages(draftKey: string, images: PromptImage[]): void {
    if (images.length > 0) imageDrafts.set(draftKey, images);
    else imageDrafts.delete(draftKey);
    if (draftKey !== currentDraftKey) return;
    renderImages();
    updateSendButton();
  }

  function removeImage(id: string): void {
    setImages(currentDraftKey, removePromptImage(currentImages(), id));
    input.focus();
  }

  /** Adds every image file of one paste or drop. Text paste continues to work
   * because the handler returns without preventing the default. */
  async function addImageFiles(files: readonly File[], draftKey: string): Promise<void> {
    const images = files.filter(isImageFile);
    if (images.length === 0) return;
    if (!currentCanEdit) return;
    const added: PromptImage[] = [];
    let failure = "";
    for (const file of images) {
      if (!canAddPromptImage([...(imageDrafts.get(draftKey) ?? []), ...added])) {
        failure = `一条消息最多 ${maxPromptImages} 张图片`;
        break;
      }
      try {
        added.push(await readPromptImage(file, (imageDrafts.get(draftKey) ?? []).length + added.length + 1));
      } catch (cause) {
        failure = errorText(cause);
      }
    }
    if (added.length > 0) {
      const current = imageDrafts.get(draftKey) ?? [];
      setImages(draftKey, added.reduce(addPromptImage, current));
    }
    setLocalError(failure);
  }

  /** The image files of one clipboard payload. */
  function clipboardImageFiles(data: DataTransfer | null): File[] {
    if (!data) return [];
    return [...data.files].filter(isImageFile);
  }

  // A file dropped outside the composer must not replace the app page.
  document.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
  document.addEventListener("drop", (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });

  element.addEventListener("paste", (event) => {
    const files = clipboardImageFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    void addImageFiles(files, currentDraftKey || "welcome");
  });

  element.addEventListener("dragover", (event) => {
    if (!event.dataTransfer) return;
    const files = [...event.dataTransfer.items].filter((item) => item.kind === "file");
    if (files.length === 0) return;
    event.preventDefault();
    element.classList.add("composer-dropping");
  });

  element.addEventListener("dragleave", (event) => {
    if (event.target instanceof Node && element.contains(event.relatedTarget as Node | null)) return;
    element.classList.remove("composer-dropping");
  });

  element.addEventListener("drop", (event) => {
    element.classList.remove("composer-dropping");
    const files = [...(event.dataTransfer?.files ?? [])].filter(isImageFile);
    if (files.length === 0) return;
    event.preventDefault();
    void addImageFiles(files, currentDraftKey || "welcome");
  });

  function addReferences(draftKey: string, picked: PromptReference[]): boolean {
    const current = referenceDrafts.get(draftKey) ?? [];
    if (!canAddReferences(current, picked)) {
      setLocalError("引用内容太多，先发送或删除一部分引用。");
      return false;
    }
    referenceDrafts.set(draftKey, mergePromptReferences(current, picked));
    if (draftKey === currentDraftKey) {
      renderReferences();
      updateSendButton();
    }
    return true;
  }

  function removeReference(id: string): void {
    const next = currentReferences().filter((reference) => reference.id !== id);
    if (next.length > 0) referenceDrafts.set(currentDraftKey, next);
    else referenceDrafts.delete(currentDraftKey);
    renderReferences();
    updateSendButton();
    input.focus();
  }

  function clearReferences(): void {
    referenceDrafts.delete(currentDraftKey);
    renderReferences();
    updateSendButton();
    input.focus();
  }

  function formatKilobytes(bytes: number): string {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  /** Everything a card hides: path, lines, source, a peek at the text, the
   * note. The prompt still carries all of it. */
  function referenceTooltip(reference: PromptReference): string {
    const parts = [
      `${reference.relativePath || reference.path}:${reference.startLine}-${reference.endLine}`,
      "选区",
    ];
    if (reference.unsaved) parts.push("未保存");
    if (reference.truncated) parts.push("已截断");
    const preview = reference.text.trim().replace(/\s+/g, " ").slice(0, 120);
    if (preview) parts.push(preview);
    if (reference.note) parts.push(`备注：${reference.note}`);
    return parts.join(" · ");
  }

  function renderReferences(): void {
    const items = currentReferences();
    referenceList.hidden = items.length === 0;
    referenceList.replaceChildren();
    if (items.length === 0) return;

    const bytes = referenceTotalBytes(items);
    const sizeText = `${formatKilobytes(bytes)} / ${formatKilobytes(maxTotalReferenceBytes)}`;

    const head = document.createElement("div");
    head.className = "prompt-composer-references-head";
    const title = document.createElement("strong");
    title.textContent = `引用 ${items.length}`;
    const total = document.createElement("span");
    total.textContent = `· 共 ${sizeText}`;
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "prompt-composer-references-clear";
    clear.textContent = "全部移除";
    clear.disabled = !currentCanEdit;
    clear.addEventListener("click", () => clearReferences());
    head.append(title, total, clear);

    const row = document.createElement("div");
    row.className = "prompt-composer-references-row";
    for (const reference of items) row.append(createReferenceCard(reference));

    const size = document.createElement("div");
    size.className = "prompt-composer-references-size";
    if (bytes >= maxTotalReferenceBytes * 0.85) size.classList.add("warn");
    const sizeLabel = document.createElement("span");
    sizeLabel.textContent = sizeText;
    const bar = document.createElement("span");
    bar.className = "prompt-composer-references-size-bar";
    const fill = document.createElement("span");
    fill.className = "prompt-composer-references-size-fill";
    fill.style.width = `${Math.min(100, (bytes / maxTotalReferenceBytes) * 100)}%`;
    bar.append(fill);
    size.append(sizeLabel, bar);

    referenceList.append(head, row, size);
  }

  function createReferenceCard(reference: PromptReference): HTMLElement {
    const card = document.createElement("div");
    card.className = "prompt-composer-reference-card";
    card.title = referenceTooltip(reference);

    const open = document.createElement("button");
    open.type = "button";
    open.className = "prompt-composer-reference-card-open";
    open.setAttribute("aria-label", `打开 ${referenceLabel(reference)}`);
    const icon = document.createElement("span");
    icon.className = "prompt-composer-reference-card-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.append(createIcon("file-text"));
    const name = document.createElement("span");
    name.className = "prompt-composer-reference-card-name";
    name.textContent = referenceFileName(reference);
    open.append(icon, name);
    open.addEventListener("click", () => callbacks.onOpenReference(reference));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "prompt-composer-reference-card-remove";
    remove.setAttribute("aria-label", `移除引用 ${referenceLabel(reference)}`);
    remove.title = "移除";
    remove.disabled = !currentCanEdit;
    remove.append(createIcon("x"));
    remove.addEventListener("click", () => removeReference(reference.id));

    card.append(open, remove);
    return card;
  }

  function renderAttachments(): void {
    const items = currentAttachments();
    attachmentList.hidden = items.length === 0;
    attachmentList.replaceChildren();
    for (const attachment of items) {
      attachmentList.append(createAttachmentChip(attachment));
    }
  }

  /** Pasted images sit above the attachments, in paste order. A render runs on
   * every session event, so the strip redraws only when its picture list
   * changes; a base64 preview is too costly to rebuild per token. */
  function renderImages(): void {
    const items = currentImages();
    const key = `${currentDraftKey}|${items.map((image) => image.id).join(",")}`;
    if (key === renderedImagesKey) return;
    renderedImagesKey = key;
    imageList.hidden = items.length === 0;
    imageList.replaceChildren();
    for (const image of items) imageList.append(createImageCard(image));
  }

  function createImageCard(image: PromptImage): HTMLElement {
    const card = document.createElement("div");
    card.className = "prompt-composer-image-card";
    card.title = `${image.name} · ${image.width}×${image.height} · ${formatImageSize(image.bytes)}`;

    const preview = document.createElement("img");
    preview.className = "prompt-composer-image-preview";
    preview.src = `data:${image.mime};base64,${image.data}`;
    preview.alt = image.name;
    preview.draggable = false;

    const name = document.createElement("span");
    name.className = "prompt-composer-image-name";
    name.textContent = image.name;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "prompt-composer-image-remove";
    remove.setAttribute("aria-label", `移除 ${image.name}`);
    remove.title = "移除";
    remove.disabled = !currentCanEdit;
    remove.append(createIcon("x"));
    remove.addEventListener("click", () => removeImage(image.id));

    card.append(preview, name, remove);
    return card;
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
    currentCanStop = state.canStop;
    currentSlashCommands = state.slashCommands;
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
      if ((carryWelcomeDraft || carryWorkspaceDraft) && !referenceDrafts.has(currentDraftKey)) {
        const carriedReferences = referenceDrafts.get(previousDraftKey);
        if (carriedReferences) {
          referenceDrafts.set(currentDraftKey, carriedReferences);
          referenceDrafts.delete(previousDraftKey);
        }
      }
      if ((carryWelcomeDraft || carryWorkspaceDraft) && !imageDrafts.has(currentDraftKey)) {
        const carriedImages = imageDrafts.get(previousDraftKey);
        if (carriedImages) {
          imageDrafts.set(currentDraftKey, carriedImages);
          imageDrafts.delete(previousDraftKey);
        }
      }
      resizeInput();
      closeSlashMenu();
    }
    renderAttachments();
    renderReferences();
    renderImages();
    element.classList.toggle("composer-centered", state.placement === "center");
    workspace.hidden = state.placement !== "center";
    input.disabled = !state.canEdit;
    const idlePlaceholder = state.placeholder?.trim() || "给 Pi 分配一个任务";
    input.placeholder = state.canEdit && !state.canSend ? "运行完成后才能发送" : idlePlaceholder;
    attachmentTrigger.disabled = !state.canEdit;
    if (!state.canEdit) closeAttachmentMenu();
    updateSendButton();
    renderError();
    if (input.disabled) {
      closeSlashMenu();
    } else if (slashMenuState.status === "open") {
      updateSlashMenu();
    }
  }

  function slashQueryKey(query: SlashCommandQuery): string {
    return `${query.start}:${query.end}:${query.query}`;
  }

  function updateSlashMenu(): void {
    if (input.disabled) {
      closeSlashMenu();
      return;
    }
    if (slashMenuState.status === "suppressed") return;
    if (input.selectionStart !== input.selectionEnd) {
      closeSlashMenu();
      return;
    }
    const query = findSlashCommandQuery(input.value, input.selectionStart);
    if (!query) {
      closeSlashMenu();
      return;
    }
    const queryKey = slashQueryKey(query);
    const matches = filterSlashCommands(currentSlashCommands, query.query);
    if (matches.length === 0) {
      closeSlashMenu();
      return;
    }
    const openState = slashMenuState.status === "open" ? slashMenuState : null;
    const sameQuery = openState !== null && slashQueryKey(openState.query) === queryKey;
    const selectedIndex = sameQuery && openState
      ? Math.min(openState.selectedIndex, matches.length - 1)
      : 0;
    const sameMatches = openState !== null
      && openState.matches.length === matches.length
      && openState.matches.every((command, index) => command.id === matches[index]?.id);
    if (sameQuery && openState?.selectedIndex === selectedIndex && sameMatches) {
      return;
    }
    slashMenuState = { status: "open", query, matches, selectedIndex };
    drawSlashMenu();
  }

  function drawSlashMenu(): void {
    if (slashMenuState.status !== "open") {
      slashMenu.hidden = true;
      slashItems.replaceChildren();
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      return;
    }

    const menuState = slashMenuState;
    slashMenu.hidden = false;
    input.setAttribute("aria-expanded", "true");
    slashItems.replaceChildren();
    menuState.matches.forEach((command, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `prompt-composer-slash-item${index === menuState.selectedIndex ? " prompt-composer-slash-item-active" : ""}`;
      button.id = `prompt-slash-option-${index}`;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", index === menuState.selectedIndex ? "true" : "false");
      button.tabIndex = -1;
      button.addEventListener("mousedown", (event) => {
        event.preventDefault();
      });
      button.addEventListener("click", () => {
        acceptSlashCommand(index);
      });

      const name = document.createElement("span");
      name.className = "prompt-composer-slash-command";
      name.textContent = `/${command.id}`;
      const description = document.createElement("span");
      description.className = "prompt-composer-slash-description";
      description.textContent = command.description;
      button.append(name, description);
      slashItems.append(button);
    });
    input.setAttribute("aria-activedescendant", `prompt-slash-option-${menuState.selectedIndex}`);
  }

  function closeSlashMenu(): void {
    if (slashMenuState.status !== "closed") slashMenuState = { status: "closed" };
    drawSlashMenu();
  }

  function suppressSlashMenu(): void {
    if (slashMenuState.status !== "open") return;
    slashMenuState = { status: "suppressed" };
    drawSlashMenu();
  }

  function moveSlashSelection(delta: number): void {
    if (slashMenuState.status !== "open") return;
    const count = slashMenuState.matches.length;
    slashMenuState = {
      ...slashMenuState,
      selectedIndex: (slashMenuState.selectedIndex + delta + count) % count,
    };
    drawSlashMenu();
    scrollSlashSelection();
  }

  function scrollSlashSelection(): void {
    if (slashMenuState.status !== "open") return;
    slashItems.children[slashMenuState.selectedIndex]?.scrollIntoView({ block: "nearest" });
  }

  function acceptSlashCommand(index = -1): void {
    if (slashMenuState.status !== "open") return;
    const selectedIndex = index >= 0 ? index : slashMenuState.selectedIndex;
    const command = slashMenuState.matches[selectedIndex];
    if (!command) return;
    const query = slashMenuState.query;
    const removal = removeSlashCommand(input.value, query);
    if (command.insertText !== undefined) {
      const before = input.value.slice(0, query.start);
      const after = input.value.slice(query.end);
      input.value = `${before}${command.insertText}${after}`;
      const cursor = before.length + command.insertText.length;
      input.setSelectionRange(cursor, cursor);
      slashMenuState = { status: "closed" };
      resizeInput();
      updateSendButton();
      drawSlashMenu();
      input.focus();
      return;
    }
    input.value = removal.text;
    input.setSelectionRange(removal.cursor, removal.cursor);
    slashMenuState = { status: "closed" };
    resizeInput();
    updateSendButton();
    drawSlashMenu();

    const commandId = command.id;
    if (commandId === "file") {
      void pickAttachments(callbacks.onPickFiles);
      return;
    }
    if (commandId === "folder") {
      void pickAttachments(callbacks.onPickFolders);
      return;
    }
    void runAction(() => callbacks.onCommand(commandId as AppSlashCommandId));
  }

  function updateSendButton(): void {
    if (currentCanStop) {
      setSendMode("stop");
      return;
    }
    setSendMode("send");
    const hasContent = input.value.trim().length > 0
      || currentReferences().length > 0
      || currentImages().length > 0;
    sendButton.disabled = !currentCanSend || !hasContent;
  }

  /** 运行中把发送按钮原地换成停止按钮，外观不变，只换图标和文案。 */
  function setSendMode(mode: "send" | "stop"): void {
    if (sendButton.dataset.mode === mode) return;
    sendButton.dataset.mode = mode;
    const stopping = mode === "stop";
    sendIcon.replaceChildren(stopping ? createStopIcon() : createIcon("arrow-up"));
    sendButton.disabled = false;
    sendButton.setAttribute("aria-label", stopping ? "停止" : "发送");
    sendButton.title = stopping ? "停止" : "发送";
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
      closeSlashMenu();
    },
    clearError: clearLocalError,
    showError: setLocalError,
    focusInput() {
      input.focus();
    },
    addPathAttachments(attachments) {
      if (attachments.length === 0) return;
      addAttachments(currentDraftKey || "welcome", attachments);
      input.focus();
    },
    addReferences(references) {
      if (references.length === 0) return false;
      const added = addReferences(currentDraftKey || "welcome", references);
      if (added) {
        clearLocalError();
        input.focus();
      }
      return added;
    },
    setMessage(text) {
      input.value = text;
      saveCurrentDraft();
      resizeInput();
      updateSendButton();
      closeSlashMenu();
      input.focus();
    },
  };
}
