import "./right-sidebar-browser.css";

import { browserPageUrl, isLocalPageUrl, localPagePath, type BrowserPage } from "../../state/right-sidebar";
import type { RightSidebarState } from "../../state/right-sidebar-store";
import { createIcon } from "../icon/icon";
import { createEmptyState, createIconButton } from "../right-sidebar/right-sidebar-parts";

export type RightSidebarBrowserCallbacks = {
  onNewPage(): void;
  onShowHome(): void;
  onShowPage(id: number): void;
  onClosePage(id: number): void;
  onStepPage(delta: number): void;
  onReloadPage(): void;
  onNavigate(address: string): void;
  onOpenUrl(url: string): void;
  onPageLoaded(id: number, href: string): void;
  onOpenExternal(url: string): void;
};

export type RightSidebarBrowserView = {
  element: HTMLElement;
  render(state: RightSidebarState): void;
};

type FrameEntry = {
  frame: HTMLIFrameElement;
  url: string;
  reload: number;
};

function createIconWrap(className: string, icon: Parameters<typeof createIcon>[0]): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = className;
  wrap.setAttribute("aria-hidden", "true");
  wrap.append(createIcon(icon));
  return wrap;
}

export function createRightSidebarBrowser(callbacks: RightSidebarBrowserCallbacks): RightSidebarBrowserView {
  const element = document.createElement("div");
  element.className = "right-sidebar-view";
  element.setAttribute("aria-label", "浏览器");
  element.hidden = true;

  const bar = document.createElement("div");
  bar.className = "right-sidebar-toolbar right-sidebar-browser-bar";
  const back = createIconButton("arrow-left", "后退", () => callbacks.onStepPage(-1));
  const forward = createIconButton("arrow-right", "前进", () => callbacks.onStepPage(1));
  const reload = createIconButton("rotate-cw", "刷新", callbacks.onReloadPage);

  const addressBox = document.createElement("label");
  addressBox.className = "search-box right-sidebar-browser-address";
  const secureIcon = createIconWrap("search-icon", "lock");
  const plainIcon = createIconWrap("search-icon", "globe");
  const address = document.createElement("input");
  address.id = "right-sidebar-browser-address";
  address.type = "text";
  address.placeholder = "输入网址";
  address.setAttribute("aria-label", "地址");
  address.autocomplete = "off";
  address.spellcheck = false;
  addressBox.append(secureIcon, plainIcon, address);

  const external = createIconButton("external-link", "在系统浏览器中打开", () => {
    if (lastUrl) callbacks.onOpenExternal(lastUrl);
  });
  const localBadge = document.createElement("span");
  localBadge.className = "right-sidebar-browser-local-badge";
  localBadge.textContent = "本地文件";
  localBadge.hidden = true;
  bar.append(back, forward, reload, addressBox, localBadge, external);

  const message = document.createElement("div");
  message.className = "right-sidebar-browser-message";
  message.setAttribute("role", "status");

  const stage = document.createElement("div");
  stage.className = "right-sidebar-browser-page";
  const overlay = document.createElement("div");
  overlay.className = "right-sidebar-browser-overlay app-scrollbar-vertical";
  overlay.hidden = true;
  stage.append(overlay);

  element.append(bar, message, stage);

  const frames = new Map<number, FrameEntry>();
  let lastBrowser: RightSidebarState["browser"] | null = null;
  let lastUrl = "";

  address.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      callbacks.onNavigate(address.value);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      address.value = lastUrl;
      address.blur();
    }
  });
  address.addEventListener("focus", () => address.select());

  function reportFrame(id: number, frame: HTMLIFrameElement): void {
    let href = "";
    try {
      href = frame.contentWindow?.location.href ?? "";
    } catch {
      href = "";
    }
    if (href && href !== "about:blank") callbacks.onPageLoaded(id, href);
  }

  function frameFor(page: BrowserPage, url: string, reloadToken: number, src: string): HTMLIFrameElement {
    let entry = frames.get(page.id);
    if (!entry) {
      const frame = document.createElement("iframe");
      frame.className = "right-sidebar-browser-frame";
      frame.setAttribute("title", "页面预览");
      frame.setAttribute("sandbox", frameSandbox(url));
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.hidden = true;
      frame.addEventListener("load", () => reportFrame(page.id, frame));
      stage.append(frame);
      entry = { frame, url: "", reload: -1 };
      frames.set(page.id, entry);
    }
    if (entry.url !== src || entry.reload !== reloadToken) {
      entry.url = src;
      entry.reload = reloadToken;
      entry.frame.setAttribute("sandbox", frameSandbox(url));
      entry.frame.src = src;
    }
    return entry.frame;
  }

  /** A workspace file runs in a tighter sandbox than a remote page: no popups,
   * no modals, no downloads. It keeps its own loopback origin, which is a
   * different origin from the app, so a module script and a relative fetch
   * still work. */
  function frameSandbox(url: string): string {
    if (isLocalPageUrl(url)) return "allow-scripts allow-same-origin allow-forms";
    return "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads";
  }

  function createHome(recent: string[]): HTMLElement {
    const home = document.createElement("div");
    home.className = "right-sidebar-browser-home";
    const title = document.createElement("strong");
    title.textContent = "输入地址开始浏览";
    const hint = document.createElement("span");
    hint.textContent = "在地址栏输入网址，或从下面选择最近打开的页面。";
    home.append(createIconWrap("right-sidebar-browser-home-icon", "globe"), title, hint);

    if (recent.length > 0) {
      const list = document.createElement("div");
      list.className = "right-sidebar-browser-recent";
      const heading = document.createElement("div");
      heading.className = "right-sidebar-browser-recent-title";
      heading.textContent = "最近打开";
      list.append(heading);
      for (const url of recent) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "right-sidebar-browser-recent-item";
        item.title = url;
        item.addEventListener("click", () => callbacks.onOpenUrl(url));
        const text = document.createElement("span");
        text.textContent = url;
        item.append(createIconWrap("right-sidebar-browser-recent-icon", "globe"), text);
        list.append(item);
      }
      home.append(list);
    }
    return home;
  }

  function createLoading(): HTMLElement {
    const state = document.createElement("div");
    state.className = "right-sidebar-browser-state";
    state.append(createEmptyState("globe", "正在加载页面", "…"));
    return state;
  }

  function createMissing(url: string): HTMLElement {
    const state = document.createElement("div");
    state.className = "right-sidebar-browser-state";
    const target = localPagePath(url) || url;
    const card = createEmptyState("file-text", "文件不存在", `这个文件已不在工作区里 · ${target}`);
    state.append(card);
    return state;
  }

  function createFailureActions(url: string): HTMLElement {
    const actions = document.createElement("div");
    actions.className = "right-sidebar-browser-actions";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "button subtle";
    retry.textContent = "重试";
    retry.addEventListener("click", () => callbacks.onReloadPage());
    actions.append(retry);
    if (!isLocalPageUrl(url)) {
      const external = document.createElement("button");
      external.type = "button";
      external.className = "button subtle";
      external.textContent = "在系统浏览器中打开";
      external.addEventListener("click", () => callbacks.onOpenExternal(url));
      actions.append(external);
    }
    return actions;
  }

  function createBlocked(url: string, reason: string): HTMLElement {
    const state = document.createElement("div");
    state.className = "right-sidebar-browser-state";
    const local = isLocalPageUrl(url);
    const card = createEmptyState(
      local ? "file-text" : "lock",
      local ? "无法打开本地页面" : "这个页面不允许嵌入",
      reason || (local ? "页面无法加载。" : "页面设置了禁止嵌入的响应头。"),
    );
    card.append(createFailureActions(url));
    state.append(card);
    return state;
  }

  function createConnectFailed(url: string, reason: string): HTMLElement {
    const state = document.createElement("div");
    state.className = "right-sidebar-browser-state";
    const card = createEmptyState("globe", "无法连接这个页面", reason);
    card.append(createFailureActions(url));
    state.append(card);
    return state;
  }

  function render(state: RightSidebarState): void {
    const browser = state.browser;
    if (browser === lastBrowser) return;
    lastBrowser = browser;

    const activeId = browser.activePageId;
    const page = browser.pages.find((item) => item.id === activeId) ?? null;
    const url = page ? browserPageUrl(page) : "";

    back.disabled = !page || page.index <= 0;
    forward.disabled = !page || page.index >= page.entries.length - 1;
    reload.disabled = !url;
    // The system browser cannot open a workspace file safely, so the panel
    // keeps it.
    external.disabled = !url || isLocalPageUrl(url);
    external.hidden = isLocalPageUrl(url);
    const local = isLocalPageUrl(url);
    const secure = !local && url.startsWith("https://");
    secureIcon.hidden = !secure;
    plainIcon.hidden = secure;
    localBadge.hidden = !local;
    if (document.activeElement !== address || url !== lastUrl) address.value = url;
    lastUrl = url;
    address.title = url;
    message.textContent = browser.message;

    for (const [id, entry] of frames) {
      if (!browser.pages.some((item) => item.id === id)) {
        entry.frame.remove();
        frames.delete(id);
      }
    }

    const liveIds = new Set<number>();
    for (const item of browser.pages) {
      const itemUrl = browserPageUrl(item);
      const probe = itemUrl ? browser.probes[itemUrl] : undefined;
      const frameable = Boolean(itemUrl) && Boolean(probe) && probe?.loading === false && probe?.frameable === true && !probe?.reason;
      if (!frameable) continue;
      const src = probe?.src && isLocalPageUrl(itemUrl) ? probe.src : itemUrl;
      liveIds.add(item.id);
      const frame = frameFor(item, itemUrl, browser.reloadToken, src);
      frame.hidden = item.id !== activeId;
    }
    for (const [id, entry] of frames) {
      if (!liveIds.has(id)) {
        entry.frame.remove();
        frames.delete(id);
      }
    }

    let content: HTMLElement | null = null;
    if (!page || !url) {
      content = createHome(browser.recent);
    } else {
      const probe = browser.probes[url];
      if (!probe || probe.loading) content = createLoading();
      else if (probe.missing) content = createMissing(url);
      else if (!probe.frameable) content = createBlocked(url, probe.reason);
      else if (probe.reason) content = createConnectFailed(url, probe.reason);
    }
    if (content) overlay.replaceChildren(content);
    overlay.hidden = content === null;
  }

  return { element, render };
}
