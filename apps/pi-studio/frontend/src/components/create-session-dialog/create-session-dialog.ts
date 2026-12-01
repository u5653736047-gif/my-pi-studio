import "./create-session-dialog.css";

import { requiredElement } from "../../lib/dom";
import { errorText } from "../../lib/errors";

export type CreateSessionFormInput = {
  name: string;
  projectPath: string;
};

export type CreateSessionDialogCallbacks = {
  onPickProject(): Promise<string>;
  onSubmit(input: CreateSessionFormInput): void;
};

export type CreateSessionDialogView = {
  element: HTMLElement;
  open(projectPath?: string): void;
  close(): void;
  reset(): void;
  showError(text: string): void;
  readonly isOpen: boolean;
};

export function createSessionDialog(callbacks: CreateSessionDialogCallbacks): CreateSessionDialogView {
  const element = document.createElement("div");
  element.id = "create-modal";
  element.className = "modal hidden";
  element.setAttribute("aria-hidden", "true");
  element.innerHTML = `
    <div id="create-backdrop" class="modal-backdrop"></div>
    <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="create-title">
      <div class="modal-header">
        <div>
          <h2 id="create-title">新建会话</h2>
          <p>选择一个项目目录，并为这个任务命名。</p>
        </div>
        <button id="close-create" class="icon-button" type="button" aria-label="关闭">×</button>
      </div>

      <div class="form-grid">
        <label class="field">
          <span>会话名称</span>
          <input id="session-name" type="text" placeholder="例如：修复登录问题" autocomplete="off" />
        </label>

        <label class="field">
          <span>项目目录</span>
          <div class="path-picker">
            <input id="project-path" type="text" placeholder="输入目录路径或选择目录" autocomplete="off" spellcheck="false" />
            <button id="browse-directory" class="button subtle" type="button">选择</button>
          </div>
        </label>
      </div>

      <div id="create-error" class="create-error hidden" role="alert"></div>

      <div class="modal-footer">
        <button id="cancel-create" class="button subtle" type="button">取消</button>
        <button id="create-session" class="button primary" type="button">创建会话</button>
      </div>
    </section>
  `;

  const backdrop = requiredElement<HTMLDivElement>(element, "#create-backdrop");
  const closeButton = requiredElement<HTMLButtonElement>(element, "#close-create");
  const cancelButton = requiredElement<HTMLButtonElement>(element, "#cancel-create");
  const createButton = requiredElement<HTMLButtonElement>(element, "#create-session");
  const browseButton = requiredElement<HTMLButtonElement>(element, "#browse-directory");
  const projectPathInput = requiredElement<HTMLInputElement>(element, "#project-path");
  const sessionNameInput = requiredElement<HTMLInputElement>(element, "#session-name");
  const error = requiredElement<HTMLDivElement>(element, "#create-error");

  let open = false;

  closeButton.addEventListener("click", close);
  cancelButton.addEventListener("click", close);
  backdrop.addEventListener("click", close);
  createButton.addEventListener("click", submit);
  browseButton.addEventListener("click", () => {
    void pickProject();
  });
  projectPathInput.addEventListener("input", updateCreateButtonState);
  sessionNameInput.addEventListener("input", updateCreateButtonState);
  updateCreateButtonState();

  async function pickProject(): Promise<void> {
    try {
      const path = await callbacks.onPickProject();
      if (path) projectPathInput.value = path;
      showError("");
      updateCreateButtonState();
    } catch (cause) {
      showError(errorText(cause));
    }
  }

  function submit(): void {
    showError("");
    const projectPath = projectPathInput.value.trim();
    const name = sessionNameInput.value.trim();
    if (!projectPath) {
      showError("请选择或输入项目目录。");
      updateCreateButtonState();
      return;
    }
    callbacks.onSubmit({ name, projectPath });
  }

  function openDialog(projectPath?: string): void {
    if (projectPath) projectPathInput.value = projectPath;
    open = true;
    showError("");
    updateCreateButtonState();
    render();
    requestAnimationFrame(() => {
      const target = projectPath ? sessionNameInput : projectPathInput;
      target.focus();
    });
  }

  function close(): void {
    open = false;
    showError("");
    render();
  }

  function render(): void {
    element.classList.toggle("hidden", !open);
    element.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function updateCreateButtonState(): void {
    createButton.disabled = projectPathInput.value.trim().length === 0;
  }

  function showError(text: string): void {
    error.textContent = text;
    error.classList.toggle("hidden", text.length === 0);
  }

  return {
    element,
    open: openDialog,
    close,
    reset() {
      projectPathInput.value = "";
      sessionNameInput.value = "";
      updateCreateButtonState();
    },
    showError,
    get isOpen() {
      return open;
    },
  };
}
