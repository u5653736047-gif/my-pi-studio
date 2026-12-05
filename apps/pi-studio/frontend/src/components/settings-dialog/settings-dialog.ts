import "./settings-dialog.css";

import { requiredElement } from "../../lib/dom";
import { createIcon } from "../icon/icon";
import { trapFocus } from "../../lib/focus-trap";
import type { FocusTrapRelease } from "../../lib/focus-trap";
import type { AuthPrompt, AuthProvider } from "../../models/auth";

export type SettingsDialogCallbacks = {
  onConfigure(providerId: string): void;
  onPromptSubmit(promptId: string, value: string): void;
  onCancelLogin(): void;
  onRemove(providerId: string): void;
};

export type SettingsDialogView = {
  element: HTMLElement;
  open(): void;
  close(): void;
  readonly isOpen: boolean;
  showLoading(): void;
  showProviders(providers: AuthProvider[]): void;
  showListError(text: string): void;
  showLoginWaiting(providerName: string): void;
  showPrompt(prompt: AuthPrompt): void;
  showLoginError(text: string): void;
  exitLogin(): void;
};

type LoginState = "waiting" | "prompt" | "error";

export function createSettingsDialog(callbacks: SettingsDialogCallbacks): SettingsDialogView {
  const element = document.createElement("div");
  element.id = "settings-modal";
  element.className = "modal hidden";
  element.setAttribute("aria-hidden", "true");
  element.innerHTML = `
    <div class="modal-backdrop" data-settings-backdrop></div>
    <section class="modal-card settings-dialog-card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <div class="modal-header">
        <div>
          <h2 id="settings-title">设置</h2>
          <p>管理模型服务的 API key。</p>
        </div>
        <button class="icon-button" type="button" data-settings-close aria-label="关闭"></button>
      </div>

      <div class="settings-dialog-list" data-settings-list-view>
        <p class="settings-dialog-desc">为 Pi 内置的模型适配器配置 API key。密钥保存在本机。已配置的模型服务会出现在会话输入区的模型选择器中。</p>
        <div class="settings-dialog-configured" data-settings-configured>还没有已配置的模型服务。</div>
        <label class="search-box settings-dialog-filter">
          <span class="search-icon" aria-hidden="true"></span>
          <input type="search" placeholder="搜索模型服务" aria-label="搜索模型服务" data-settings-filter autocomplete="off" />
        </label>
        <div class="settings-dialog-message hidden" data-settings-loading>正在加载模型服务…</div>
        <div class="settings-dialog-error hidden" data-settings-list-error role="alert"></div>
        <div class="settings-dialog-providers" data-settings-providers></div>
      </div>

      <div class="settings-dialog-login hidden" data-settings-login-view>
        <h3 class="settings-dialog-login-title" data-settings-login-title></h3>
        <div class="settings-dialog-message" data-settings-login-waiting>正在连接模型服务…</div>
        <div class="settings-dialog-prompt hidden" data-settings-prompt-area>
          <label class="field">
            <span data-settings-prompt-message></span>
            <input data-settings-prompt-input autocomplete="off" spellcheck="false" />
            <select data-settings-prompt-select class="hidden"></select>
          </label>
        </div>
        <div class="settings-dialog-error hidden" data-settings-login-error role="alert"></div>
        <div class="settings-dialog-login-footer">
          <button class="button subtle" type="button" data-settings-login-cancel>取消</button>
          <button class="button primary" type="button" data-settings-login-submit>继续</button>
        </div>
      </div>
    </section>
  `;

  const backdrop = requiredElement<HTMLDivElement>(element, "[data-settings-backdrop]");
  const dialogCard = requiredElement<HTMLElement>(element, ".settings-dialog-card");
  const closeButton = requiredElement<HTMLButtonElement>(element, "[data-settings-close]");
  closeButton.append(createIcon("x"));
  requiredElement(element, ".search-icon").append(createIcon("search"));
  const listView = requiredElement<HTMLDivElement>(element, "[data-settings-list-view]");
  const loginView = requiredElement<HTMLDivElement>(element, "[data-settings-login-view]");
  const filterInput = requiredElement<HTMLInputElement>(element, "[data-settings-filter]");
  const configuredSummary = requiredElement<HTMLDivElement>(element, "[data-settings-configured]");
  const loading = requiredElement<HTMLDivElement>(element, "[data-settings-loading]");
  const listError = requiredElement<HTMLDivElement>(element, "[data-settings-list-error]");
  const providersList = requiredElement<HTMLDivElement>(element, "[data-settings-providers]");
  const loginTitle = requiredElement<HTMLHeadingElement>(element, "[data-settings-login-title]");
  const loginWaiting = requiredElement<HTMLDivElement>(element, "[data-settings-login-waiting]");
  const promptArea = requiredElement<HTMLDivElement>(element, "[data-settings-prompt-area]");
  const promptMessage = requiredElement<HTMLSpanElement>(element, "[data-settings-prompt-message]");
  const promptInput = requiredElement<HTMLInputElement>(element, "[data-settings-prompt-input]");
  const promptSelect = requiredElement<HTMLSelectElement>(element, "[data-settings-prompt-select]");
  const loginError = requiredElement<HTMLDivElement>(element, "[data-settings-login-error]");
  const loginCancel = requiredElement<HTMLButtonElement>(element, "[data-settings-login-cancel]");
  const loginSubmit = requiredElement<HTMLButtonElement>(element, "[data-settings-login-submit]");

  let open = false;
  let releaseFocusTrap: FocusTrapRelease | null = null;
  let providers: AuthProvider[] = [];
  let inLoginView = false;
  let loginState: LoginState = "waiting";
  let currentPrompt: AuthPrompt | null = null;

  closeButton.addEventListener("click", close);
  backdrop.addEventListener("click", close);
  filterInput.addEventListener("input", drawProviders);
  loginCancel.addEventListener("click", cancelOrBack);
  loginSubmit.addEventListener("click", submitPrompt);
  promptInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submitPrompt();
    }
  });
  promptInput.addEventListener("input", updateSubmitState);

  function cancelOrBack(): void {
    if (loginState === "error") {
      exitLogin();
      return;
    }
    exitLogin();
    callbacks.onCancelLogin();
  }

  function submitPrompt(): void {
    if (!currentPrompt || loginState !== "prompt") return;
    const value = readPromptValue().trim();
    if (!value) return;
    const promptId = currentPrompt.promptId;
    currentPrompt = null;
    setLoginState("waiting");
    callbacks.onPromptSubmit(promptId, value);
  }

  function readPromptValue(): string {
    if (!promptSelect.classList.contains("hidden")) {
      return promptSelect.value;
    }
    return promptInput.value;
  }

  function setLoginState(state: LoginState): void {
    loginState = state;
    loginWaiting.classList.toggle("hidden", state !== "waiting");
    promptArea.classList.toggle("hidden", state !== "prompt");
    loginSubmit.classList.toggle("hidden", state === "error");
    loginCancel.textContent = state === "error" ? "返回" : "取消";
    if (state !== "error") showLoginErrorText("");
  }

  function updateSubmitState(): void {
    loginSubmit.disabled = loginState === "prompt" && readPromptValue().trim().length === 0;
  }

  function drawProviders(): void {
    providersList.replaceChildren();
    const configuredProviders = providers.filter((provider) => Boolean(provider.credentialType));
    configuredSummary.textContent = configuredProviders.length === 0
      ? "还没有已配置的模型服务。"
      : `已配置 ${configuredProviders.length} 个：${configuredProviders.map((provider) => provider.name).join("、")}`;
    const query = filterInput.value.trim().toLowerCase();
    const matched = providers.filter((provider) => {
      if (!query) return true;
      return provider.name.toLowerCase().includes(query) || provider.id.toLowerCase().includes(query);
    });
    if (matched.length === 0) {
      const empty = document.createElement("div");
      empty.className = "settings-dialog-message";
      empty.textContent = providers.length === 0 ? "没有可配置的模型服务。" : "没有匹配的模型服务。";
      providersList.append(empty);
      return;
    }
    for (const provider of matched) {
      providersList.append(createProviderRow(provider));
    }
  }

  function createProviderRow(provider: AuthProvider): HTMLElement {
    const row = document.createElement("div");
    row.className = "settings-dialog-provider";

    const main = document.createElement("div");
    main.className = "settings-dialog-provider-main";
    const name = document.createElement("strong");
    name.className = "settings-dialog-provider-name";
    name.textContent = provider.name;
    const status = document.createElement("span");
    const configured = Boolean(provider.credentialType);
    status.className = configured
      ? "settings-dialog-provider-status configured"
      : "settings-dialog-provider-status";
    status.textContent = configured ? "已配置" : "未配置";
    main.append(name, status);

    const actions = document.createElement("div");
    actions.className = "settings-dialog-provider-actions";
    const configure = document.createElement("button");
    configure.className = "button subtle settings-dialog-configure";
    configure.type = "button";
    configure.textContent = configured ? "重新配置" : "配置";
    configure.addEventListener("click", () => callbacks.onConfigure(provider.id));
    actions.append(configure);
    if (configured) {
      const remove = document.createElement("button");
      remove.className = "button subtle settings-dialog-remove";
      remove.type = "button";
      remove.textContent = "移除";
      remove.addEventListener("click", () => callbacks.onRemove(provider.id));
      actions.append(remove);
    }

    row.append(main, actions);
    return row;
  }

  function showLoginErrorText(text: string): void {
    loginError.textContent = text;
    loginError.classList.toggle("hidden", text.length === 0);
  }

  function showListError(text: string): void {
    loading.classList.add("hidden");
    listError.textContent = text;
    listError.classList.toggle("hidden", text.length === 0);
  }

  function render(): void {
    element.classList.toggle("hidden", !open);
    element.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function renderViews(): void {
    listView.classList.toggle("hidden", inLoginView);
    loginView.classList.toggle("hidden", !inLoginView);
  }

  function close(): void {
    if (!open) return;
    const cancelNeeded = inLoginView && loginState !== "error";
    if (inLoginView) exitLogin();
    if (cancelNeeded) callbacks.onCancelLogin();
    open = false;
    releaseFocusTrap?.();
    releaseFocusTrap = null;
    render();
  }

  function exitLogin(): void {
    inLoginView = false;
    currentPrompt = null;
    showLoginErrorText("");
    renderViews();
  }

  return {
    element,
    open() {
      const wasOpen = open;
      open = true;
      showListError("");
      render();
      if (wasOpen) return;
      releaseFocusTrap = trapFocus(dialogCard);
      requestAnimationFrame(() => {
        if (open) filterInput.focus();
      });
    },
    close,
    get isOpen() {
      return open;
    },
    showLoading() {
      providers = [];
      providersList.replaceChildren();
      configuredSummary.textContent = "正在检查已配置的模型服务…";
      showListError("");
      loading.classList.remove("hidden");
    },
    showProviders(nextProviders: AuthProvider[]) {
      providers = nextProviders;
      loading.classList.add("hidden");
      showListError("");
      drawProviders();
    },
    showListError,
    showLoginWaiting(providerName: string) {
      inLoginView = true;
      currentPrompt = null;
      loginTitle.textContent = `配置 ${providerName}`;
      setLoginState("waiting");
      renderViews();
    },
    showPrompt(prompt: AuthPrompt) {
      if (!inLoginView) return;
      currentPrompt = prompt;
      promptMessage.textContent = prompt.message || "请输入";
      const isSelect = prompt.type === "select" && (prompt.options?.length ?? 0) > 0;
      promptSelect.classList.toggle("hidden", !isSelect);
      promptInput.classList.toggle("hidden", isSelect);
      if (isSelect) {
        promptSelect.replaceChildren();
        for (const option of prompt.options ?? []) {
          const item = document.createElement("option");
          item.value = option.id;
          item.textContent = option.description ? `${option.label} — ${option.description}` : option.label;
          promptSelect.append(item);
        }
      } else {
        promptInput.type = prompt.type === "secret" ? "password" : "text";
        promptInput.placeholder = prompt.placeholder ?? "";
        promptInput.value = "";
      }
      setLoginState("prompt");
      updateSubmitState();
      requestAnimationFrame(() => {
        if (isSelect) promptSelect.focus();
        else promptInput.focus();
      });
    },
    showLoginError(text: string) {
      if (!inLoginView) return;
      currentPrompt = null;
      setLoginState("error");
      showLoginErrorText(text);
    },
    exitLogin,
  };
}
