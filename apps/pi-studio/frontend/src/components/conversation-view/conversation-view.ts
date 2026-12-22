import "./conversation-view.css";

import { requiredElement } from "../../lib/dom";
import { renderMarkdown } from "../../lib/markdown";
import type { Session } from "../../models/session";
import type { BotAvatarIcon, BotTone } from "../../state/bots";
import type {
  ConversationEntry,
  TextConversationBlock,
  UserConversationEntry,
} from "../../state/conversation";
import {
  buildConversationFeed,
  type ConversationFeed,
  type ConversationFeedItem,
} from "../../state/conversation-feed";
import {
  computeScrollbarMetrics,
  isPointerNearRightEdge,
  scrollTopFromThumbOffset,
  type ScrollbarMetrics,
} from "../../state/scrollbar";
import { applyBotAvatar, createBotAvatar } from "../bot-avatar/bot-avatar";
import { createIcon } from "../icon/icon";

export type ConversationViewBot = {
  name: string;
  tone: BotTone;
  icon: BotAvatarIcon;
};

export type ConversationViewState = {
  session: Session | undefined;
  entries: readonly ConversationEntry[];
  loading?: boolean;
  error?: string;
  /** 当前 Bot 的展示身份；未提供时使用通用头像。 */
  bot?: ConversationViewBot;
};

export type ConversationViewCallbacks = {
  onRetry?(sessionId: string): void;
  /** Returns a data URL for one image the user pasted into a message. */
  onLoadImage?(path: string): Promise<string>;
};

export type ConversationView = {
  element: HTMLElement;
  render(state: ConversationViewState): void;
};

type CachedItem = {
  node: HTMLElement;
  signature: string;
};

type ScrollAnchor = {
  node: HTMLElement;
  offset: number;
};

type ScrollMemory = {
  top: number;
  stick: boolean;
};

const stickToBottomDistance = 72;
const showBottomButtonDistance = 120;
const hideBottomButtonDistance = 8;
const fallbackBot: ConversationViewBot = { name: "Bot", tone: "blue", icon: "sparkles" };

export function createConversationView(callbacks: ConversationViewCallbacks = {}): ConversationView {
  const element = document.createElement("section");
  element.className = "conversation-view";
  element.setAttribute("aria-label", "对话");
  element.innerHTML = `
    <div class="conversation-view-recovery" role="alert" hidden>
      <div class="conversation-view-recovery-text">会话运行出错。发送下一条消息会自动恢复。</div>
      <div class="conversation-view-recovery-detail" hidden></div>
    </div>
    <div class="conversation-view-scroll-area">
      <div class="conversation-view-scroll">
        <div class="conversation-view-empty"></div>
        <div class="conversation-view-items"></div>
      </div>
      <div class="conversation-view-scrollbar" aria-hidden="true">
        <div class="conversation-view-scrollbar-thumb"></div>
      </div>
      <button class="conversation-view-bottom-button" type="button" aria-label="跳到最新" title="跳到最新" aria-hidden="true" inert></button>
    </div>
  `;

  const recovery = requiredElement<HTMLDivElement>(element, ".conversation-view-recovery");
  const recoveryDetail = requiredElement<HTMLDivElement>(element, ".conversation-view-recovery-detail");
  const scrollArea = requiredElement<HTMLDivElement>(element, ".conversation-view-scroll-area");
  const scroller = requiredElement<HTMLDivElement>(element, ".conversation-view-scroll");
  const scrollbarTrack = requiredElement<HTMLDivElement>(element, ".conversation-view-scrollbar");
  const scrollbarThumb = requiredElement<HTMLDivElement>(element, ".conversation-view-scrollbar-thumb");
  const empty = requiredElement<HTMLDivElement>(element, ".conversation-view-empty");
  const items = requiredElement<HTMLDivElement>(element, ".conversation-view-items");
  const bottomButton = requiredElement<HTMLButtonElement>(element, ".conversation-view-bottom-button");
  bottomButton.append(createIcon("arrow-down"));

  const itemNodes = new Map<string, CachedItem>();
  const scrollMemory = new Map<string, ScrollMemory>();
  const contentSignatures = new Map<string, string>();
  const unreadSessions = new Set<string>();
  const pendingMeasurements = new Set<HTMLElement>();
  let runNode: HTMLElement | null = null;
  let runAvatar: HTMLElement | null = null;
  let runLabel: HTMLElement | null = null;
  let measuredWidth = 0;
  let scrollAnchor: ScrollAnchor | null = null;
  let currentState: ConversationViewState = { session: undefined, entries: [] };
  let currentSessionId = "";
  let stickToBottom = true;
  let bottomButtonVisible = false;
  let jumpingToBottom = false;
  let pointerNearScrollbar = false;
  let draggingScrollbar = false;
  let dragStartY = 0;
  let dragStartThumbOffset = 0;
  let dragMetrics: ScrollbarMetrics = {
    scrollable: false,
    thumbHeight: 0,
    thumbOffset: 0,
    maxScrollTop: 0,
    maxThumbOffset: 0,
  };

  scroller.addEventListener("scroll", () => {
    if (scroller.clientWidth !== measuredWidth) return;
    stickToBottom = distanceToBottom() < stickToBottomDistance;
    if (currentSessionId && !currentState.loading) rememberScroll(currentSessionId);
    if (currentSessionId && distanceToBottom() <= hideBottomButtonDistance) {
      unreadSessions.delete(currentSessionId);
    }
    updateBottomButton();
    updateScrollbar();
    rememberScrollAnchor();
  });

  // 用户手动滚动后，放弃“跳到最新”的收尾状态。
  scroller.addEventListener("wheel", () => {
    jumpingToBottom = false;
  }, { passive: true });
  scroller.addEventListener("pointerdown", () => {
    jumpingToBottom = false;
  });

  scrollArea.addEventListener("pointermove", (event) => {
    const rect = scrollArea.getBoundingClientRect();
    const near = isPointerNearRightEdge(event.clientX, rect.right);
    if (near !== pointerNearScrollbar) {
      pointerNearScrollbar = near;
      syncScrollbarVisibility();
    }
  });

  scrollArea.addEventListener("pointerleave", () => {
    if (!pointerNearScrollbar) return;
    pointerNearScrollbar = false;
    syncScrollbarVisibility();
  });

  scrollbarTrack.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const metrics = currentScrollbarMetrics();
    if (!metrics.scrollable) return;
    event.preventDefault();
    const trackRect = scrollbarTrack.getBoundingClientRect();
    let startOffset = metrics.thumbOffset;
    if (event.target !== scrollbarThumb) {
      startOffset = event.clientY - trackRect.top - metrics.thumbHeight / 2;
      scroller.scrollTop = scrollTopFromThumbOffset(startOffset, metrics);
      startOffset = currentScrollbarMetrics().thumbOffset;
    }
    startScrollbarDrag(event.clientY, startOffset, metrics);
  });

  if (typeof ResizeObserver !== "undefined") {
    const resizeObserver = new ResizeObserver(() => {
      const resized = measureEntries();
      if (resized || (stickToBottom && !jumpingToBottom)) restoreScrollAnchor();
      updateScrollbar();
      rememberScrollAnchor();
    });
    resizeObserver.observe(scroller);
    resizeObserver.observe(items);
  }

  document.fonts?.addEventListener("loadingdone", () => {
    measureEntries(true);
    restoreScrollAnchor();
    updateScrollbar();
    rememberScrollAnchor();
  });

  bottomButton.addEventListener("click", () => {
    stickToBottom = true;
    jumpingToBottom = true;
    bottomButtonVisible = false;
    if (currentSessionId) unreadSessions.delete(currentSessionId);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: reduced ? "auto" : "smooth" });
    if (currentSessionId) rememberScroll(currentSessionId);
    updateBottomButton();
    updateScrollbar();
  });

  function render(state: ConversationViewState): void {
    const nextSessionId = state.session?.id ?? "";
    if (currentSessionId !== nextSessionId) {
      if (currentSessionId) rememberScroll(currentSessionId);
      clearItems();
      currentSessionId = nextSessionId;
      stickToBottom = scrollMemory.get(nextSessionId)?.stick ?? true;
      bottomButtonVisible = false;
      jumpingToBottom = false;
    }
    currentState = state;

    const bot = state.bot ?? fallbackBot;
    const feed = buildConversationFeed(state.entries, {
      sessionWorking: state.session?.state === "busy",
    });

    renderRecoveryBanner(state.session);
    renderEmpty(state.session, feed, bot);
    renderFeed(feed, bot);
    const resized = measureEntries();
    noteContentSignature(feedSignature(feed, bot));
    if (resized && scrollAnchor) restoreScrollAnchor();
    else applyScrollPosition();
    updateScrollbar();
    rememberScrollAnchor();
  }

  function measureEntries(force = false): boolean {
    const width = scroller.clientWidth;
    if (!width) return false;
    const resized = width !== measuredWidth;
    const nodes = resized || force
      ? Array.from(items.children).filter((node): node is HTMLElement => node instanceof HTMLElement)
      : [...pendingMeasurements].filter((node) => node.isConnected);
    for (const node of nodes) node.classList.remove("conversation-view-entry-measured");
    const heights = nodes.map((node) => node.getBoundingClientRect().height);
    nodes.forEach((node, index) => {
      node.style.setProperty("--conversation-view-entry-height", `${heights[index]}px`);
      node.classList.add("conversation-view-entry-measured");
    });
    pendingMeasurements.clear();
    measuredWidth = width;
    return resized;
  }

  function rememberScrollAnchor(): void {
    const top = scroller.getBoundingClientRect().top;
    let start = 0;
    let end = items.children.length;
    while (start < end) {
      const middle = Math.floor((start + end) / 2);
      const node = items.children.item(middle);
      if (node && node.getBoundingClientRect().bottom <= top) start = middle + 1;
      else end = middle;
    }
    const node = items.children.item(start);
    scrollAnchor = node instanceof HTMLElement
      ? { node, offset: node.getBoundingClientRect().top - top }
      : null;
  }

  function restoreScrollAnchor(): void {
    if (stickToBottom) {
      scroller.scrollTop = scroller.scrollHeight;
    } else if (scrollAnchor?.node.isConnected) {
      const offset = scrollAnchor.node.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTop += offset - scrollAnchor.offset;
    }
    if (currentSessionId && !currentState.loading) rememberScroll(currentSessionId);
    updateBottomButton();
  }

  function currentScrollbarMetrics(): ScrollbarMetrics {
    return computeScrollbarMetrics({
      scrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
      scrollTop: scroller.scrollTop,
      trackHeight: scrollbarTrack.clientHeight,
    });
  }

  function updateScrollbar(): void {
    const metrics = currentScrollbarMetrics();
    dragMetrics = metrics;
    if (metrics.scrollable) {
      scrollbarThumb.style.height = `${metrics.thumbHeight}px`;
      scrollbarThumb.style.transform = `translateY(${metrics.thumbOffset}px)`;
    }
    syncScrollbarVisibility(metrics.scrollable);
  }

  function syncScrollbarVisibility(scrollable = dragMetrics.scrollable): void {
    const visible = scrollable && (pointerNearScrollbar || draggingScrollbar);
    scrollbarTrack.classList.toggle("visible", visible);
    scrollbarTrack.classList.toggle("dragging", draggingScrollbar);
  }

  function startScrollbarDrag(startY: number, startThumbOffset: number, metrics: ScrollbarMetrics): void {
    draggingScrollbar = true;
    dragStartY = startY;
    dragStartThumbOffset = startThumbOffset;
    dragMetrics = metrics;
    document.documentElement.classList.add("is-dragging-scrollbar");
    syncScrollbarVisibility(true);

    const onPointerMove = (moveEvent: PointerEvent) => {
      const nextOffset = dragStartThumbOffset + (moveEvent.clientY - dragStartY);
      scroller.scrollTop = scrollTopFromThumbOffset(nextOffset, dragMetrics);
    };

    const finishDrag = (endEvent?: PointerEvent) => {
      if (!draggingScrollbar) return;
      draggingScrollbar = false;
      document.documentElement.classList.remove("is-dragging-scrollbar");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
      window.removeEventListener("blur", finishBlur);
      if (endEvent) {
        const rect = scrollArea.getBoundingClientRect();
        const insideVertically = endEvent.clientY >= rect.top && endEvent.clientY <= rect.bottom;
        pointerNearScrollbar = insideVertically && isPointerNearRightEdge(endEvent.clientX, rect.right);
      } else {
        pointerNearScrollbar = false;
      }
      updateScrollbar();
    };

    const finishBlur = () => finishDrag();

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
    window.addEventListener("blur", finishBlur);
  }

  function rememberScroll(sessionId: string): void {
    scrollMemory.set(sessionId, {
      top: scroller.scrollTop,
      stick: stickToBottom,
    });
  }

  function clearItems(): void {
    for (const record of itemNodes.values()) record.node.remove();
    itemNodes.clear();
    runNode?.remove();
    pendingMeasurements.clear();
    measuredWidth = 0;
    scrollAnchor = null;
  }

  function distanceToBottom(): number {
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  }

  function applyScrollPosition(): void {
    if (!currentSessionId) {
      updateBottomButton();
      return;
    }
    if (stickToBottom) {
      scroller.scrollTop = scroller.scrollHeight;
      unreadSessions.delete(currentSessionId);
    } else {
      const memory = scrollMemory.get(currentSessionId);
      if (memory) {
        const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        scroller.scrollTop = Math.min(memory.top, maxTop);
      }
    }
    updateBottomButton();
  }

  function updateBottomButton(): void {
    if (!currentSessionId) {
      bottomButtonVisible = false;
      jumpingToBottom = false;
    } else {
      const distance = distanceToBottom();
      if (jumpingToBottom && distance <= hideBottomButtonDistance) jumpingToBottom = false;
      if (!jumpingToBottom) {
        // 出现：离底部超过 120px，或者用户不在底部时来了新内容。
        // 消失：回到离底部 8px 以内。
        if (distance <= hideBottomButtonDistance) bottomButtonVisible = false;
        else if (distance > showBottomButtonDistance || unreadSessions.has(currentSessionId)) {
          bottomButtonVisible = true;
        }
      }
    }
    bottomButton.classList.toggle("visible", bottomButtonVisible);
    bottomButton.toggleAttribute("inert", !bottomButtonVisible);
    bottomButton.setAttribute("aria-hidden", String(!bottomButtonVisible));
  }

  function noteContentSignature(signature: string): void {
    if (!currentSessionId) return;
    const previous = contentSignatures.get(currentSessionId);
    if (previous !== undefined && previous !== signature && !stickToBottom) {
      unreadSessions.add(currentSessionId);
    }
    contentSignatures.set(currentSessionId, signature);
  }

  function renderRecoveryBanner(session: Session | undefined): void {
    const visible = session?.state === "error";
    recovery.hidden = !visible;
    if (!visible) return;
    const detail = session?.lastError?.trim() ?? "";
    recoveryDetail.hidden = detail.length === 0;
    recoveryDetail.textContent = detail;
  }

  function renderEmpty(session: Session | undefined, feed: ConversationFeed, bot: ConversationViewBot): void {
    const visible = currentState.entries.length === 0 && !feed.running;
    empty.hidden = !visible;
    if (!visible) {
      empty.replaceChildren();
      return;
    }
    empty.replaceChildren();

    if (currentState.loading) {
      empty.textContent = "正在加载会话消息。";
      return;
    }

    if (currentState.error) {
      const wrapper = document.createElement("div");
      wrapper.className = "conversation-view-load-error";
      wrapper.setAttribute("role", "alert");

      const text = document.createElement("div");
      text.className = "conversation-view-load-error-text";
      text.textContent = `会话消息加载失败：${currentState.error}`;
      wrapper.append(text);

      if (callbacks.onRetry && session) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "conversation-view-retry-button";
        retry.textContent = "重试";
        retry.addEventListener("click", () => callbacks.onRetry?.(session.id));
        wrapper.append(retry);
      }
      empty.append(wrapper);
      return;
    }

    empty.textContent = session
      ? `还没有消息。给${bot.name}发第一条消息，开始你们的常驻对话。`
      : "创建或选择一个 Bot 开始对话。";
  }

  function renderFeed(feed: ConversationFeed, bot: ConversationViewBot): void {
    const desired: HTMLElement[] = [];
    const visibleKeys = new Set<string>();
    for (const item of feed.items) {
      visibleKeys.add(item.key);
      desired.push(cachedItemNode(item, bot));
    }
    if (feed.running) {
      visibleKeys.add("__running__");
      desired.push(ensureRunNode(bot));
    }
    syncChildOrder(items, desired);
    for (const [key, record] of itemNodes) {
      if (visibleKeys.has(key)) continue;
      record.node.remove();
      itemNodes.delete(key);
    }
  }

  function cachedItemNode(item: ConversationFeedItem, bot: ConversationViewBot): HTMLElement {
    const signature = itemSignature(item, bot);
    const existing = itemNodes.get(item.key);
    if (existing && existing.signature === signature) return existing.node;
    const node = renderItem(item, bot);
    if (existing) existing.node.replaceWith(node);
    itemNodes.set(item.key, { node, signature });
    pendingMeasurements.add(node);
    return node;
  }

  function renderItem(item: ConversationFeedItem, bot: ConversationViewBot): HTMLElement {
    switch (item.kind) {
      case "user":
        return renderUserEntry(item.entry);
      case "reply":
        return renderReplyEntry(item.blocks, item.time, bot);
      case "error":
        return renderErrorEntry(item.text, bot);
      case "notice":
        return renderNoticeEntry(item.text);
    }
  }

  function renderUserEntry(entry: UserConversationEntry): HTMLElement {
    const article = document.createElement("article");
    article.className = "conversation-view-entry conversation-view-user-entry";

    const images = renderUserImages(entry);
    if (images) article.append(images);

    const bubble = document.createElement("div");
    bubble.className = "conversation-view-user-bubble";
    bubble.textContent = entry.text;

    const time = document.createElement("time");
    time.className = "conversation-view-time";
    time.dateTime = entry.time;
    time.textContent = formatTime(entry.time);
    time.title = formatFullTime(entry.time);

    article.append(bubble, time);
    return article;
  }

  /** The images the user pasted sit above the message text. A path that cannot
   * be read drops out of the strip instead of leaving a broken box. */
  function renderUserImages(entry: UserConversationEntry): HTMLElement | null {
    const paths = entry.images ?? [];
    if (paths.length === 0 || !callbacks.onLoadImage) return null;
    const strip = document.createElement("div");
    strip.className = "conversation-view-user-images";
    for (const path of paths) {
      const holder = document.createElement("div");
      holder.className = "conversation-view-user-image";
      const image = document.createElement("img");
      image.alt = "粘贴的图片";
      image.draggable = false;
      holder.append(image);
      strip.append(holder);
      void callbacks.onLoadImage(path)
        .then((source) => {
          if (source) image.src = source;
          else holder.remove();
        })
        .catch(() => holder.remove());
    }
    return strip;
  }

  function renderReplyEntry(
    blocks: readonly TextConversationBlock[],
    timeValue: string,
    bot: ConversationViewBot,
  ): HTMLElement {
    const article = document.createElement("article");
    article.className = "conversation-view-entry conversation-view-assistant-entry";

    const marker = createBotAvatar({
      tone: bot.tone,
      icon: bot.icon,
      size: "md",
      className: "conversation-view-agent-marker",
    });

    const body = document.createElement("div");
    body.className = "conversation-view-assistant-body";

    const blocksContainer = document.createElement("div");
    blocksContainer.className = "conversation-view-final-blocks leading";
    for (const block of blocks) blocksContainer.append(renderTextBlock(block));
    body.append(blocksContainer);

    if (timeValue) {
      const meta = document.createElement("div");
      meta.className = "conversation-view-reply-meta";
      const time = document.createElement("time");
      time.className = "conversation-view-reply-time";
      time.dateTime = timeValue;
      time.textContent = formatTime(timeValue);
      time.title = formatFullTime(timeValue);
      meta.append(time);
      body.append(meta);
    }

    article.append(marker, body);
    return article;
  }

  function renderTextBlock(block: TextConversationBlock): HTMLElement {
    const container = document.createElement("div");
    container.className = "conversation-view-text";

    const content = document.createElement("div");
    content.className = "conversation-view-text-content";
    if (block.text) {
      content.append(renderMarkdown(block.text, { className: "conversation-view-markdown", copyButtons: true }));
    }
    container.append(content);
    return container;
  }

  function renderErrorEntry(text: string, bot: ConversationViewBot): HTMLElement {
    const article = document.createElement("article");
    article.className = "conversation-view-entry conversation-view-assistant-entry conversation-view-error-entry";

    const marker = createBotAvatar({
      tone: bot.tone,
      icon: bot.icon,
      size: "md",
      className: "conversation-view-agent-marker",
    });

    const body = document.createElement("div");
    body.className = "conversation-view-assistant-body";

    const error = document.createElement("div");
    error.className = "conversation-view-inline-error";
    error.setAttribute("role", "alert");
    error.textContent = text;
    body.append(error);

    article.append(marker, body);
    return article;
  }

  function renderNoticeEntry(text: string): HTMLElement {
    const article = document.createElement("article");
    article.className = "conversation-view-entry conversation-view-notice";
    article.textContent = text;
    return article;
  }

  function ensureRunNode(bot: ConversationViewBot): HTMLElement {
    if (!runNode) {
      runNode = document.createElement("article");
      runNode.className = "conversation-view-entry conversation-view-assistant-entry conversation-view-run-entry";

      runAvatar = createBotAvatar({
        tone: bot.tone,
        icon: bot.icon,
        size: "md",
        className: "conversation-view-agent-marker",
      });

      const body = document.createElement("div");
      body.className = "conversation-view-assistant-body";

      const line = document.createElement("div");
      line.className = "conversation-view-waiting";
      line.setAttribute("role", "status");
      const dot = document.createElement("span");
      dot.className = "conversation-view-waiting-dot";
      dot.setAttribute("aria-hidden", "true");
      runLabel = document.createElement("span");
      runLabel.className = "conversation-view-waiting-text";
      line.append(dot, runLabel);
      body.append(line);
      runNode.append(runAvatar, body);
    }
    if (runAvatar) applyBotAvatar(runAvatar, bot.tone, bot.icon);
    if (runLabel) runLabel.textContent = `${bot.name}正在处理…`;
    pendingMeasurements.add(runNode);
    return runNode;
  }

  return {
    element,
    render,
  };
}

function syncChildOrder(container: HTMLElement, desired: readonly HTMLElement[]): void {
  let index = 0;
  for (const node of desired) {
    const current = container.children.item(index);
    if (current !== node) container.insertBefore(node, current);
    index += 1;
  }
  while (container.children.length > desired.length) {
    container.lastElementChild?.remove();
  }
}

function itemSignature(item: ConversationFeedItem, bot: ConversationViewBot): string {
  const botKey = `${bot.name}:${bot.tone}:${bot.icon}`;
  switch (item.kind) {
    case "user":
      return `user:${item.entry.id}:${item.entry.revision}:${item.entry.images?.join("|") ?? ""}`;
    case "reply":
      return `reply:${botKey}:${item.time}:${item.blocks
        .map((block) => `${block.id}:${block.revision}:${block.text}`)
        .join(",")}`;
    case "error":
      return `error:${botKey}:${item.text}`;
    case "notice":
      return `notice:${item.text}`;
  }
}

function feedSignature(feed: ConversationFeed, bot: ConversationViewBot): string {
  const botKey = `${bot.name}:${bot.tone}:${bot.icon}`;
  const parts = feed.items.map((item) => {
    if (item.kind === "user") {
      return `u:${item.key}:${item.entry.revision}:${item.entry.images?.length ?? 0}`;
    }
    if (item.kind === "reply") {
      return `r:${item.key}:${item.blocks.map((block) => `${block.id}:${block.revision}:${block.text.length}`).join(",")}`;
    }
    if (item.kind === "error") return `e:${item.key}:${item.text}`;
    return `n:${item.key}:${item.text}`;
  });
  return `${feed.running ? "run" : "idle"}:${botKey}:${parts.join("|")}`;
}

function formatTime(value: string): string {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) return "";
  return time.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function formatFullTime(value: string): string {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) return value;
  return time.toLocaleString("zh-CN");
}
