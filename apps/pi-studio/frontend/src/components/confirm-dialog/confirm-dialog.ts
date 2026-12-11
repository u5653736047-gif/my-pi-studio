import "./confirm-dialog.css";

import { requiredElement } from "../../lib/dom";
import { trapFocus, type FocusTrapRelease } from "../../lib/focus-trap";
import { setHeadingText } from "../../lib/typography";

export type ConfirmDialogOptions = {
  title: string;
  body: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
};

export type ConfirmDialogView = {
  element: HTMLElement;
  confirm(options: ConfirmDialogOptions): Promise<boolean>;
  close(): void;
  readonly isOpen: boolean;
};

let nextConfirmDialogId = 0;

export function createConfirmDialog(): ConfirmDialogView {
  nextConfirmDialogId += 1;
  const titleId = `confirm-dialog-title-${nextConfirmDialogId}`;

  const element = document.createElement("div");
  element.className = "confirm-dialog";
  element.hidden = true;
  element.setAttribute("aria-hidden", "true");
  element.innerHTML = `
    <div class="confirm-dialog-backdrop" data-confirm-dialog-backdrop></div>
    <section class="confirm-dialog-card" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <div class="confirm-dialog-header">
        <h2 class="confirm-dialog-title" id="${titleId}"></h2>
        <button class="confirm-dialog-close" type="button" data-confirm-dialog-close aria-label="关闭">×</button>
      </div>
      <p class="confirm-dialog-body" data-confirm-dialog-body></p>
      <div class="confirm-dialog-footer">
        <button class="button subtle" type="button" data-confirm-dialog-cancel></button>
        <button class="button primary" type="button" data-confirm-dialog-confirm></button>
      </div>
    </section>
  `;

  const backdrop = requiredElement<HTMLDivElement>(element, "[data-confirm-dialog-backdrop]");
  const card = requiredElement<HTMLElement>(element, ".confirm-dialog-card");
  const closeButton = requiredElement<HTMLButtonElement>(element, "[data-confirm-dialog-close]");
  const title = requiredElement<HTMLHeadingElement>(element, ".confirm-dialog-title");
  const body = requiredElement<HTMLParagraphElement>(element, "[data-confirm-dialog-body]");
  const cancelButton = requiredElement<HTMLButtonElement>(element, "[data-confirm-dialog-cancel]");
  const confirmButton = requiredElement<HTMLButtonElement>(element, "[data-confirm-dialog-confirm]");

  let open = false;
  let releaseFocus: FocusTrapRelease | null = null;
  let resolvePending: ((value: boolean) => void) | null = null;

  closeButton.addEventListener("click", close);
  backdrop.addEventListener("click", close);
  cancelButton.addEventListener("click", close);
  confirmButton.addEventListener("click", () => finish(true));

  function settle(value: boolean): void {
    const resolve = resolvePending;
    resolvePending = null;
    resolve?.(value);
  }

  function finish(value: boolean): void {
    if (!open) return;
    open = false;
    settle(value);
    document.removeEventListener("keydown", onKeydown, true);
    render();
    const release = releaseFocus;
    releaseFocus = null;
    release?.();
  }

  function close(): void {
    finish(false);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!open || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  function render(): void {
    element.hidden = !open;
    element.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function confirm(options: ConfirmDialogOptions): Promise<boolean> {
    settle(false);
    const danger = options.danger === true;
    setHeadingText(title, options.title);
    body.textContent = options.body;
    cancelButton.textContent = options.cancelText ?? "取消";
    confirmButton.textContent = options.confirmText ?? "确认";
    confirmButton.className = danger ? "button danger" : "button primary";

    const result = new Promise<boolean>((resolve) => {
      resolvePending = resolve;
    });
    if (!open) {
      open = true;
      render();
      document.addEventListener("keydown", onKeydown, true);
      releaseFocus = trapFocus(card);
    }
    (danger ? cancelButton : confirmButton).focus();
    return result;
  }

  return {
    element,
    confirm,
    close,
    get isOpen() {
      return open;
    },
  };
}
