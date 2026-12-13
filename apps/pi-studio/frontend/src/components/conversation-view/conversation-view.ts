import "./conversation-view.css";

import { requiredElement } from "../../lib/dom";
import { createIcon, createToolIcon } from "../icon/icon";
import { createPiLogo } from "../pi-logo/pi-logo";
import type { ForkSessionTarget, Session } from "../../models/session";
import { detectCodeLanguage, highlightCodeLines, toolArgumentCode, type CodeToken } from "../../state/code-highlight";
import type {
  ConversationBlock,
  ConversationEntry,
  ConversationRoundStatus,
  NoticeConversationEntry,
  TextConversationBlock,
  ThinkingConversationBlock,
  ToolConversationBlock,
  UserConversationEntry,
} from "../../state/conversation";
import {
  conversationRunRevision,
  forkTargetForRun,
  groupConversationRuns,
  splitConversationRun,
  type ConversationRun,
  type ConversationRunSplit,
} from "../../state/conversation-run";
import {
  computeScrollbarMetrics,
  isPointerNearRightEdge,
  scrollTopFromThumbOffset,
  type ScrollbarMetrics,
} from "../../state/scrollbar";
import {
  groupToolActivity,
  toolRunActive,
  toolRunFailureCount,
  type ToolActivityItem,
  type ToolActivityRow,
} from "../../state/tool-activity";
import {
  CODEMODE_CALLS_PREVIEW_COUNT,
  codemodePresentation,
  formatCodemodeCost,
  isCodemodeTool,
  type CodemodeNestedCall,
  type CodemodeOutputPreview,
  type CodemodePresentation,
  type CodemodeScriptPreview,
} from "../../state/tool-codemode";
import { defaultToolDisplaySettings, type ToolDisplaySettings } from "../../state/tool-display-settings";
import {
  isFileChangeTool,
  toolFileSummary,
  type ToolFileChange,
  type ToolFileSummary,
} from "../../state/tool-file-change";
import { renderMarkdown } from "../../lib/markdown";

export type ConversationViewState = {
  session: Session | undefined;
  entries: readonly ConversationEntry[];
  loading?: boolean;
  error?: string;
  toolDisplay?: ToolDisplaySettings;
};

export type ConversationViewCallbacks = {
  onRetry?(sessionId: string): void;
  onFork?(sessionId: string, target: ForkSessionTarget): void;
  /** Returns a data URL for one image the user pasted into a message. */
  onLoadImage?(path: string): Promise<string>;
};

export type ConversationView = {
  element: HTMLElement;
  render(state: ConversationViewState): void;
};

type EntryNode = {
  node: HTMLElement;
  revision: number;
};

type ToolToggleSummaryView = {
  container: HTMLSpanElement;
  fileName: HTMLSpanElement;
  diffStats: HTMLSpanElement;
  added: HTMLSpanElement;
  removed: HTMLSpanElement;
};

type TraceToggleView = {
  button: HTMLButtonElement;
  icon: HTMLSpanElement;
  label: HTMLSpanElement;
  summary?: ToolToggleSummaryView;
  meta: HTMLSpanElement;
};

type TraceDrawerView = {
  section: HTMLElement;
  toggle: TraceToggleView;
  drawer: HTMLDivElement;
  body: HTMLDivElement;
};

type RunNode = {
  node: HTMLElement;
  revision: string;
  waiting: HTMLDivElement;
  waitingText: HTMLSpanElement;
  process: TraceDrawerView;
  finalBlocks: HTMLDivElement;
  feedback: HTMLDivElement;
  footer: HTMLDivElement;
  run: ConversationRun;
};

type BlockNode =
  | {
      kind: "thinking";
      node: HTMLElement;
      revision: string;
      drawer: TraceDrawerView;
      preview: HTMLSpanElement;
      block: ThinkingConversationBlock;
    }
  | {
      kind: "tool";
      node: HTMLElement;
      revision: string;
      drawer: TraceDrawerView;
      block: ToolConversationBlock;
    }
  | {
      kind: "text";
      node: HTMLElement;
      revision: string;
    };

type ScrollAnchor = {
  node: HTMLElement;
  offset: number;
};

type ScrollMemory = {
  top: number;
  stick: boolean;
};

type CodemodeSectionKind = "script" | "calls" | "output";

const stickToBottomDistance = 72;
const showBottomButtonDistance = 120;
const hideBottomButtonDistance = 8;

export function createConversationView(callbacks: ConversationViewCallbacks = {}): ConversationView {
  const element = document.createElement("section");
  element.className = "conversation-view";
  element.setAttribute("aria-label", "会话内容");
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

  const entryNodes = new Map<string, EntryNode>();
  const runNodes = new Map<string, RunNode>();
  const blockNodes = new Map<string, BlockNode>();
  const expandedOverrides = new Map<string, boolean>();
  const codemodeSectionOverrides = new Map<string, boolean>();
  const runExpansionOverrides = new Map<string, boolean>();
  const toolRunExpansionOverrides = new Map<string, boolean>();
  const scrollMemory = new Map<string, ScrollMemory>();
  const contentSignatures = new Map<string, string>();
  const unreadSessions = new Set<string>();
  const pendingMeasurements = new Set<HTMLElement>();
  let measuredWidth = 0;
  let scrollAnchor: ScrollAnchor | null = null;
  let currentState: ConversationViewState = { session: undefined, entries: [] };
  let currentSessionId = "";
  let stickToBottom = true;
  let bottomButtonVisible = false;
  let jumpingToBottom = false;
  let toolClockTimer: number | undefined;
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
      clearEntryNodes();
      currentSessionId = nextSessionId;
      stickToBottom = scrollMemory.get(nextSessionId)?.stick ?? true;
      bottomButtonVisible = false;
      jumpingToBottom = false;
    }
    currentState = state;

    renderRecoveryBanner(state.session);
    renderEntries(state.session, state.entries);
    const resized = measureEntries();
    noteContentSignature(state.entries);
    if (resized && scrollAnchor) restoreScrollAnchor();
    else applyScrollPosition();
    updateScrollbar();
    rememberScrollAnchor();
    ensureToolClock();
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

  function clearEntryNodes(): void {
    for (const record of entryNodes.values()) record.node.remove();
    for (const record of runNodes.values()) record.node.remove();
    for (const record of blockNodes.values()) record.node.remove();
    entryNodes.clear();
    runNodes.clear();
    blockNodes.clear();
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

  function noteContentSignature(entries: readonly ConversationEntry[]): void {
    if (!currentSessionId) return;
    const signature = contentSignature(entries);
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

  function renderEntries(session: Session | undefined, entries: readonly ConversationEntry[]): void {
    renderEmpty(session, entries);

    const rows = groupConversationRuns(entries);
    const visibleEntryIds = new Set<string>();
    const visibleRunKeys = new Set<string>();
    const visibleBlockIds = new Set<string>();

    let orderIndex = 0;
    const placeRow = (node: HTMLElement) => {
      const current = items.children.item(orderIndex);
      if (current !== node) items.insertBefore(node, current);
      orderIndex += 1;
    };

    for (const row of rows) {
      if (row.kind === "user" || row.kind === "notice") {
        visibleEntryIds.add(row.entry.id);
        placeRow(cachedEntryNode(row.entry));
        continue;
      }
      visibleRunKeys.add(row.run.key);
      syncRunContent(row.run, visibleEntryIds, visibleBlockIds);
      placeRow(cachedRunNode(row.run));
    }

    for (const [id, record] of entryNodes) {
      if (visibleEntryIds.has(id)) continue;
      record.node.remove();
      entryNodes.delete(id);
    }
    for (const [key, record] of runNodes) {
      if (visibleRunKeys.has(key)) continue;
      record.node.remove();
      runNodes.delete(key);
    }
    for (const [id, record] of blockNodes) {
      if (visibleBlockIds.has(id)) continue;
      record.node.remove();
      blockNodes.delete(id);
    }
  }

  function syncRunContent(run: ConversationRun, visibleEntryIds: Set<string>, visibleBlockIds: Set<string>): void {
    for (const notice of run.notices) visibleEntryIds.add(notice.id);
    for (const entry of run.entries) {
      for (const block of entry.blocks) {
        if (block.kind === "tool" && block.nestedTools) {
          for (const nested of block.nestedTools) {
            visibleBlockIds.add(nested.id);
            cachedBlockNode(nested);
          }
        }
        visibleBlockIds.add(block.id);
        cachedBlockNode(block);
      }
    }
  }

  function cachedEntryNode(entry: UserConversationEntry | NoticeConversationEntry): HTMLElement {
    let record = entryNodes.get(entry.id);
    if (!record) {
      record = { node: renderStandaloneEntry(entry), revision: entry.revision };
      entryNodes.set(entry.id, record);
      pendingMeasurements.add(record.node);
    } else if (record.revision !== entry.revision) {
      const nextNode = renderStandaloneEntry(entry);
      record.node.replaceWith(nextNode);
      record.node = nextNode;
      record.revision = entry.revision;
      pendingMeasurements.add(record.node);
    }
    return record.node;
  }

  function cachedRunNode(run: ConversationRun): HTMLElement {
    const revision = runNodeRevision(run);
    let record = runNodes.get(run.key);
    if (!record) {
      record = createRunView(run);
      runNodes.set(run.key, record);
      updateRunView(record, run, revision);
      pendingMeasurements.add(record.node);
    } else if (record.revision !== revision) {
      updateRunView(record, run, revision);
      pendingMeasurements.add(record.node);
    } else {
      record.run = run;
    }
    return record.node;
  }

  function blockNodeRevision(block: ConversationBlock): string {
    if (block.kind !== "tool") return String(block.revision);
    const codemodeState = isCodemodeTool(block.name)
      ? `:${Number(isCodemodeSectionExpanded(block, "script"))}${Number(isCodemodeSectionExpanded(block, "calls"))}${Number(isCodemodeSectionExpanded(block, "output"))}`
      : "";
    return `${block.revision}:${isExpanded(block, isToolAutoExpanded(block))}:${currentState.session?.projectPath ?? ""}${codemodeState}`;
  }

  function cachedBlockNode(block: ConversationBlock): HTMLElement {
    const revision = blockNodeRevision(block);
    let record = blockNodes.get(block.id);
    if (!record || record.kind !== block.kind) {
      const created = createBlockNode(block);
      if (record) record.node.replaceWith(created.node);
      record = created;
      blockNodes.set(block.id, record);
    } else if (record.revision !== revision) {
      updateBlockNode(record, block);
    } else if (record.kind === "thinking" && block.kind === "thinking") {
      record.block = block;
    } else if (record.kind === "tool" && block.kind === "tool") {
      record.block = block;
    }
    return record.node;
  }

  function renderToolRunRow(row: Extract<ToolActivityRow, { kind: "toolRun" }>): HTMLElement {
    const section = document.createElement("section");
    section.className = "conversation-view-tool-run";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "conversation-view-tool-run-toggle";

    const chevron = document.createElement("span");
    chevron.className = "conversation-view-tool-run-chevron";
    chevron.append(createIcon("chevron-right"));
    chevron.setAttribute("aria-hidden", "true");

    const title = document.createElement("span");
    title.className = "conversation-view-tool-run-title";
    const failures = toolRunFailureCount(row.blocks);
    title.textContent = `${row.blocks.length} 个工具调用${failures > 0 ? `（${failures} 个失败）` : ""}`;
    toggle.append(chevron, title);

    const card = document.createElement("div");
    card.className = "conversation-view-tool-run-card";
    const rows = document.createElement("div");
    rows.className = "conversation-view-tool-run-rows";
    card.append(rows);

    const drawer = document.createElement("div");
    drawer.className = "conversation-view-drawer conversation-view-tool-run-drawer";
    const clip = document.createElement("div");
    clip.className = "conversation-view-drawer-clip";
    const inner = document.createElement("div");
    inner.className = "conversation-view-drawer-inner conversation-view-tool-run-drawer-inner";
    inner.append(card);
    clip.append(inner);
    drawer.append(clip);
    section.append(toggle, drawer);

    const expanded = toolRunExpansionOverrides.get(row.key) ?? true;
    const applyExpanded = (nextExpanded: boolean) => {
      toggle.setAttribute("aria-expanded", nextExpanded ? "true" : "false");
      drawer.classList.toggle("conversation-view-drawer-expanded", nextExpanded);
      drawer.setAttribute("aria-hidden", nextExpanded ? "false" : "true");
      drawer.toggleAttribute("inert", !nextExpanded);
    };
    applyExpanded(expanded);
    toggle.addEventListener("click", () => {
      const nextExpanded = toggle.getAttribute("aria-expanded") !== "true";
      toolRunExpansionOverrides.set(row.key, nextExpanded);
      applyExpanded(nextExpanded);
    });

    if (toolRunActive(row.blocks)) section.classList.add("active");
    if (failures > 0) section.classList.add("has-failures");
    syncChildOrder(rows, row.blocks.map((block) => cachedBlockNode(block)));
    return section;
  }

  function runNodeRevision(run: ConversationRun): string {
    const settings = currentState.toolDisplay ?? defaultToolDisplaySettings;
    return `${conversationRunRevision(run)}:${isRunExpanded(run)}:${settings.successExpansion}:${settings.failureExpansion}`;
  }

  function renderEmpty(session: Session | undefined, entries: readonly ConversationEntry[]): void {
    empty.hidden = entries.length > 0;
    if (entries.length > 0) return;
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
      ? "发送第一条消息。Pi 的思考、工具调用和回复会显示在这里。"
      : "创建或选择一个会话开始工作。";
  }

  function renderStandaloneEntry(entry: UserConversationEntry | NoticeConversationEntry): HTMLElement {
    switch (entry.kind) {
      case "user":
        return renderUserEntry(entry);
      case "notice":
        return renderNoticeEntry(entry);
      default:
        return document.createElement("article");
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

  function createRunView(initialRun: ConversationRun): RunNode {
    const article = document.createElement("article");
    article.className = "conversation-view-entry conversation-view-assistant-entry";

    const marker = document.createElement("div");
    marker.className = "conversation-view-agent-marker";
    marker.append(createPiLogo());
    marker.setAttribute("aria-hidden", "true");

    const body = document.createElement("div");
    body.className = "conversation-view-assistant-body";

    const waiting = document.createElement("div");
    waiting.className = "conversation-view-waiting";
    waiting.hidden = true;
    const dot = document.createElement("span");
    dot.className = "conversation-view-waiting-dot";
    const waitingText = document.createElement("span");
    waiting.append(dot, waitingText);

    const record: RunNode = {
      node: article,
      revision: "",
      waiting,
      waitingText,
      process: createTraceDrawer({
        bodyClassName: "conversation-view-process-body",
        toggleClassName: "conversation-view-process-toggle",
        onToggle: () => toggleRun(record.run, !isRunExpanded(record.run)),
      }),
      finalBlocks: document.createElement("div"),
      feedback: document.createElement("div"),
      footer: document.createElement("div"),
      run: initialRun,
    };
    record.process.toggle.label.textContent = "工作过程";
    record.process.section.hidden = true;
    record.finalBlocks.className = "conversation-view-final-blocks";
    record.feedback.className = "conversation-view-run-feedback";
    record.footer.className = "conversation-view-run-footer";
    record.footer.hidden = true;

    body.append(waiting, record.process.section, record.finalBlocks, record.feedback, record.footer);
    article.append(marker, body);
    return record;
  }

  function updateRunView(record: RunNode, run: ConversationRun, revision: string): void {
    record.run = run;
    record.revision = revision;

    const split = splitConversationRun(run);
    const active = isRunActive(run);
    record.node.className = `conversation-view-entry conversation-view-assistant-entry${active ? " streaming" : ""}`;

    const errorMessages = runErrorMessages(run, split);
    const hasErrorFeedback = errorMessages.length > 0 || run.round?.status === "error";
    const hasBlocks = run.entries.some((entry) => entry.blocks.length > 0);
    const showWaiting = !hasBlocks && run.entries.length > 0 && (active || !hasErrorFeedback);
    record.waiting.hidden = !showWaiting;
    if (showWaiting) {
      record.waitingText.textContent = active ? "Pi 正在准备回复" : "Pi 没有返回内容";
    }

    const processCount = split.processBlocks.length + split.processNotices.length;
    record.process.section.hidden = processCount === 0;
    if (processCount > 0) {
      const status = runExpansionStatus(run);
      record.process.section.className = `conversation-view-process ${status}`;
      record.process.toggle.meta.textContent = `${runProcessStatusText(run)} · ${processCount} 项`;
      setTraceDrawerExpanded(record.process, isRunExpanded(run));

      const processBlocks = new Set(split.processBlocks);
      const processNotices = new Set(split.processNotices);
      const activityItems: ToolActivityItem[] = [];
      for (const entry of run.orderedEntries) {
        if (entry.kind === "notice") {
          if (processNotices.has(entry)) activityItems.push({ kind: "notice", notice: entry });
          continue;
        }
        for (const block of entry.blocks) {
          if (!processBlocks.has(block)) continue;
          if (block.kind === "tool") {
            activityItems.push({ kind: "tool", block });
          } else {
            activityItems.push({ kind: "block", block });
          }
        }
      }

      const desiredProcessNodes: HTMLElement[] = [];
      for (const row of groupToolActivity(activityItems)) {
        if (row.kind === "notice") {
          desiredProcessNodes.push(cachedEntryNode(row.notice));
        } else if (row.kind === "block") {
          desiredProcessNodes.push(cachedBlockNode(row.block));
        } else {
          desiredProcessNodes.push(renderToolRunRow(row));
        }
      }
      syncChildOrder(record.process.body, desiredProcessNodes);
    } else {
      record.process.body.replaceChildren();
    }

    const desiredFinalNodes = split.finalBlocks.map((block) => cachedBlockNode(block));
    record.finalBlocks.hidden = desiredFinalNodes.length === 0;
    record.finalBlocks.classList.toggle("leading", processCount === 0 && !showWaiting);
    syncChildOrder(record.finalBlocks, desiredFinalNodes);

    record.feedback.replaceChildren();
    appendRunFeedback(run, split, record.feedback, errorMessages);
    record.feedback.hidden = record.feedback.childElementCount === 0;

    record.footer.replaceChildren();
    const session = currentState.session;
    const forkTarget = session && callbacks.onFork ? forkTargetForRun(run) : undefined;
    const finalEntry = run.entries.at(-1);
    if (session && forkTarget && finalEntry) {
      const forkButton = document.createElement("button");
      forkButton.type = "button";
      forkButton.className = "conversation-view-fork-button";
      forkButton.setAttribute("aria-label", "从这条回复分叉会话");
      forkButton.title = "从这条回复分叉会话";
      const forkIcon = document.createElement("span");
      forkIcon.className = "conversation-view-fork-button-icon";
      forkIcon.setAttribute("aria-hidden", "true");
      forkIcon.append(createIcon("git-fork"));
      const forkLabel = document.createElement("span");
      forkLabel.textContent = "分叉";
      forkButton.append(forkIcon, forkLabel);
      forkButton.addEventListener("click", () => callbacks.onFork?.(session.id, forkTarget));

      const time = document.createElement("time");
      time.className = "conversation-view-run-footer-time";
      const rawTime = finalEntry.endedAt ?? finalEntry.time;
      if (rawTime) time.dateTime = rawTime;
      time.textContent = formatTime(rawTime);
      time.title = formatFullTime(rawTime);
      record.footer.append(forkButton, time);
    }
    record.footer.hidden = !session || !forkTarget || !finalEntry;
  }

  function appendRunFeedback(run: ConversationRun, split: ConversationRunSplit, body: HTMLElement, errorMessages: string[]): void {
    for (const text of errorMessages) {
      const error = document.createElement("div");
      error.className = "conversation-view-inline-error";
      error.setAttribute("role", "alert");
      error.textContent = text;
      body.append(error);
    }

    if (run.round?.status === "error" && errorMessages.length === 0) {
      const error = document.createElement("div");
      error.className = "conversation-view-inline-error";
      error.setAttribute("role", "alert");
      error.textContent = split.terminalErrorNotice?.text ?? "本轮运行失败";
      body.append(error);
    }

    if (errorMessages.length > 0 || run.round?.status === "error") return;
    const stopped = run.round?.status === "stopped" || run.entries.some((entry) => entry.status === "stopped");
    if (stopped) {
      body.append(createTurnStatus("stopped", "已停止，回复可能不完整"));
    }
  }

  function isRunActive(run: ConversationRun): boolean {
    if (run.round) return run.round.status === "active";
    return run.entries.some((entry) => entry.status === "streaming");
  }

  function runProcessStatusText(run: ConversationRun): string {
    const status = runExpansionStatus(run);
    switch (status) {
      case "active":
        return "进行中";
      case "completed":
        return "已完成";
      case "stopped":
        return "已停止";
      case "error":
        return "错误";
      default:
        return status;
    }
  }

  function createTurnStatus(status: "stopped", text: string): HTMLElement {
    const element = document.createElement("div");
    element.className = `conversation-view-turn-status ${status}`;
    element.textContent = text;
    return element;
  }

  function renderNoticeEntry(entry: NoticeConversationEntry): HTMLElement {
    const article = document.createElement("article");
    article.className = `conversation-view-entry conversation-view-notice ${entry.tone}`;
    article.textContent = entry.text;
    if (entry.tone === "error") article.setAttribute("role", "alert");
    return article;
  }

  function createBlockNode(block: ConversationBlock): BlockNode {
    switch (block.kind) {
      case "thinking":
        return createThinkingBlockView(block);
      case "tool":
        return createToolBlockView(block);
      case "text":
        return { kind: "text", node: renderTextBlock(block), revision: blockNodeRevision(block) };
    }
  }

  function updateBlockNode(record: BlockNode, block: ConversationBlock): void {
    if (record.kind === "thinking" && block.kind === "thinking") {
      updateThinkingBlockView(record, block);
      return;
    }
    if (record.kind === "tool" && block.kind === "tool") {
      updateToolBlockView(record, block);
      return;
    }
    if (record.kind === "text" && block.kind === "text") {
      const nextNode = renderTextBlock(block);
      record.node.replaceWith(nextNode);
      record.node = nextNode;
      record.revision = blockNodeRevision(block);
    }
  }

  function createThinkingBlockView(initialBlock: ThinkingConversationBlock): Extract<BlockNode, { kind: "thinking" }> {
    const drawer = createTraceDrawer({
      bodyClassName: "conversation-view-thinking-body",
      onToggle: () => toggleBlock(record.block, !isExpanded(record.block, record.block.streaming)),
    });
    const header = document.createElement("div");
    header.className = "conversation-view-thinking-header";
    const preview = document.createElement("span");
    preview.className = "conversation-view-thinking-preview";
    preview.hidden = true;
    preview.setAttribute("aria-hidden", "true");
    drawer.section.insertBefore(header, drawer.drawer);
    header.append(drawer.toggle.button, preview);
    const record: Extract<BlockNode, { kind: "thinking" }> = {
      kind: "thinking",
      node: drawer.section,
      revision: blockNodeRevision(initialBlock),
      drawer,
      preview,
      block: initialBlock,
    };
    updateThinkingBlockView(record, initialBlock);
    return record;
  }

  function updateThinkingBlockView(
    record: Extract<BlockNode, { kind: "thinking" }>,
    block: ThinkingConversationBlock,
  ): void {
    record.block = block;
    record.revision = blockNodeRevision(block);
    record.node.className = `conversation-view-thinking${block.streaming ? " streaming" : ""}`;
    record.drawer.toggle.label.textContent = block.streaming ? "正在思考" : "思考完成";
    record.drawer.toggle.meta.textContent = block.streaming ? "接收中" : thinkingMeta(block);
    const expanded = isExpanded(block, block.streaming);
    setTraceDrawerExpanded(record.drawer, expanded);
    syncThinkingPreview(record, expanded);
    record.drawer.body.textContent = thinkingText(block);
  }

  function syncThinkingPreview(record: Extract<BlockNode, { kind: "thinking" }>, expanded: boolean): void {
    const text = thinkingPreviewText(record.block);
    const visible = record.block.streaming && !expanded && text.length > 0;
    record.preview.hidden = !visible;
    record.preview.textContent = visible ? text : "";
    if (visible) record.preview.scrollLeft = record.preview.scrollWidth;
  }

  function renderTextBlock(block: TextConversationBlock): HTMLElement {
    const container = document.createElement("div");
    container.className = `conversation-view-text${block.streaming ? " streaming" : ""}`;

    const content = document.createElement("div");
    content.className = "conversation-view-text-content";
    if (block.text) {
      content.append(renderMarkdown(block.text, { className: "conversation-view-markdown", copyButtons: true }));
    } else if (block.streaming) {
      content.textContent = " ";
    }
    container.append(content);

    if (block.streaming) {
      const cursor = document.createElement("span");
      cursor.className = "conversation-view-stream-cursor";
      cursor.setAttribute("aria-hidden", "true");
      container.append(cursor);
    }
    return container;
  }

  function isToolAutoExpanded(block: ToolConversationBlock): boolean {
    if (block.parentToolCallId) return false;
    if (block.status !== "completed" && block.status !== "failed") return false;
    const settings = currentState.toolDisplay ?? defaultToolDisplaySettings;
    const failed = block.status === "failed" || block.isError;
    return failed ? settings.failureExpansion === "expanded" : settings.successExpansion === "expanded";
  }

  function createToolBlockView(initialBlock: ToolConversationBlock): Extract<BlockNode, { kind: "tool" }> {
    const drawer = createTraceDrawer({
      bodyClassName: "conversation-view-tool-body",
      tool: true,
      onToggle: () => toggleBlock(record.block, !isExpanded(record.block, isToolAutoExpanded(record.block))),
    });
    const record: Extract<BlockNode, { kind: "tool" }> = {
      kind: "tool",
      node: drawer.section,
      revision: blockNodeRevision(initialBlock),
      drawer,
      block: initialBlock,
    };
    updateToolBlockView(record, initialBlock);
    return record;
  }

  function updateToolBlockView(
    record: Extract<BlockNode, { kind: "tool" }>,
    block: ToolConversationBlock,
  ): void {
    record.block = block;
    record.revision = blockNodeRevision(block);
    record.node.className = `conversation-view-tool ${block.status}`;

    const failed = block.status === "failed" || block.isError;
    const summary = toolFileSummary(block, currentState.session?.projectPath);
    const codemode = codemodePresentation(block, currentState.session?.projectPath);
    const change = summary?.change;
    const detailParts: string[] = [];
    if (codemode) {
      if (codemode.headerSummary) detailParts.push(codemode.headerSummary);
    } else if (!summary) {
      const target = toolTarget(block);
      if (target) detailParts.push(target);
    }
    const timing = toolTimingText(block);
    const trailingParts = timing ? [...detailParts, timing] : detailParts;

    record.drawer.toggle.label.textContent = block.name || "tool";
    updateToolToggleSummary(record.drawer.toggle, summary);
    renderToolMeta(record.drawer.toggle.meta, failed ? "失败" : toolStatusLabel(block), failed, trailingParts);
    record.drawer.toggle.icon.replaceChildren(createToolIcon(block.name));
    record.drawer.toggle.button.title = block.toolCallId ?? "";

    const startedAt = block.status === "running" && block.startedAt ? Date.parse(block.startedAt) : NaN;
    if (Number.isFinite(startedAt)) {
      const clockPrefixParts = [toolStatusLabel(block), ...detailParts].filter(Boolean);
      record.drawer.toggle.button.dataset.startedAt = String(startedAt);
      record.drawer.toggle.button.dataset.clockPrefix = clockPrefixParts.join(" · ");
    } else {
      delete record.drawer.toggle.button.dataset.startedAt;
      delete record.drawer.toggle.button.dataset.clockPrefix;
    }

    setTraceDrawerExpanded(record.drawer, isExpanded(block, isToolAutoExpanded(block)));

    const body = record.drawer.body;
    body.replaceChildren();
    if (isFileChangeTool(block.name)) {
      if (summary) {
        body.append(createToolFilePath(summary.target.relativePath, summary.target.rawPath));
      }
      if (change) {
        body.append(createFileChangeDetail(change));
      } else if (block.status === "preparing") {
        body.append(createToolHint("正在生成文件变更"));
      } else {
        body.append(createToolHint("文件变更参数不完整"));
      }
      if (block.output && failed) {
        body.append(createToolSection("输出", block.output, "output"));
      } else if (block.status === "running") {
        body.append(createToolHint("工具正在运行"));
      } else if (block.status === "pending") {
        body.append(createToolHint("等待工具执行"));
      }
    } else if (codemode) {
      appendCodemodeDetail(body, block, codemode, failed);
    } else {
      if (block.argumentsText) {
        body.append(createToolSection("参数", block.argumentsText, "arguments", block.name));
      } else if (block.status === "preparing") {
        body.append(createToolHint("正在生成参数"));
      }

      if (block.output) {
        body.append(createToolSection("输出", block.output, "output"));
      } else if (block.status === "running") {
        body.append(createToolHint("工具正在运行"));
      } else if (block.status === "pending") {
        body.append(createToolHint("等待工具执行"));
      }
    }

    if (body.childElementCount === 0) {
      body.append(createToolHint(block.status === "failed" ? "工具没有返回输出" : "没有工具输出"));
    }
  }

  function createTraceDrawer(options: {
    bodyClassName: string;
    tool?: boolean;
    toggleClassName?: string;
    onToggle(): void;
  }): TraceDrawerView {
    const section = document.createElement("section");
    const toggle = createTraceToggle({
      tool: options.tool,
      onToggle: options.onToggle,
    });
    if (options.toggleClassName) toggle.button.classList.add(options.toggleClassName);

    const drawer = document.createElement("div");
    drawer.className = "conversation-view-drawer";

    const clip = document.createElement("div");
    clip.className = "conversation-view-drawer-clip";

    const body = document.createElement("div");
    body.className = `conversation-view-drawer-inner ${options.bodyClassName}`;

    clip.append(body);
    drawer.append(clip);
    section.append(toggle.button, drawer);
    return { section, toggle, drawer, body };
  }

  function setTraceDrawerExpanded(view: TraceDrawerView, expanded: boolean): void {
    view.toggle.button.setAttribute("aria-expanded", expanded ? "true" : "false");
    view.drawer.classList.toggle("conversation-view-drawer-expanded", expanded);
    view.drawer.setAttribute("aria-hidden", expanded ? "false" : "true");
    view.drawer.toggleAttribute("inert", !expanded);
  }

  function createTraceToggle(input: {
    tool?: boolean;
    onToggle(): void;
  }): TraceToggleView {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `conversation-view-trace-toggle${input.tool ? " tool" : ""}`;
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", input.onToggle);

    const icon = document.createElement("span");
    icon.className = "conversation-view-trace-icon";
    icon.append(createIcon(input.tool ? "wrench" : "sparkles"));
    icon.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "conversation-view-trace-label";

    let summary: ToolToggleSummaryView | undefined;
    if (input.tool) {
      const container = document.createElement("span");
      container.className = "conversation-view-tool-file-summary";
      container.hidden = true;

      const fileName = document.createElement("span");
      fileName.className = "conversation-view-tool-file-name";

      const diffStats = document.createElement("span");
      diffStats.className = "conversation-view-tool-diff-stats";
      diffStats.hidden = true;

      const added = document.createElement("span");
      added.className = "conversation-view-tool-diff-added";

      const removed = document.createElement("span");
      removed.className = "conversation-view-tool-diff-removed";

      diffStats.append(added, removed);
      container.append(fileName, diffStats);
      summary = { container, fileName, diffStats, added, removed };
    }

    const meta = document.createElement("span");
    meta.className = "conversation-view-trace-meta";

    const chevron = document.createElement("span");
    chevron.className = "conversation-view-trace-chevron";
    chevron.append(createIcon("chevron-right"));
    chevron.setAttribute("aria-hidden", "true");

    if (summary) {
      button.append(icon, label, summary.container, chevron, meta);
    } else {
      button.append(icon, label, chevron, meta);
    }
    return { button, icon, label, summary, meta };
  }

  function updateToolToggleSummary(toggle: TraceToggleView, summary: ToolFileSummary | undefined): void {
    const view = toggle.summary;
    if (!view) return;
    const hasSummary = Boolean(summary);
    toggle.button.classList.toggle("has-file-summary", hasSummary);
    view.container.hidden = !hasSummary;
    if (!summary) {
      view.fileName.textContent = "";
      view.fileName.removeAttribute("title");
      view.diffStats.hidden = true;
      view.added.textContent = "";
      view.removed.textContent = "";
      return;
    }
    view.fileName.textContent = summary.target.fileName;
    view.fileName.title = summary.target.rawPath;
    if (summary.diff) {
      view.diffStats.hidden = false;
      view.added.textContent = `+${summary.diff.added}`;
      view.removed.textContent = `-${summary.diff.removed}`;
    } else {
      view.diffStats.hidden = true;
      view.added.textContent = "";
      view.removed.textContent = "";
    }
  }

  function renderToolMeta(
    meta: HTMLElement,
    statusText: string,
    failed: boolean,
    trailingParts: readonly string[],
  ): void {
    const trailingText = trailingParts.filter(Boolean).join(" · ");
    if (!failed) {
      meta.textContent = [statusText, trailingText].filter(Boolean).join(" · ");
      return;
    }
    const status = document.createElement("span");
    status.className = "conversation-view-tool-status-failed";
    status.textContent = statusText;
    if (trailingText) {
      meta.replaceChildren(status, document.createTextNode(` · ${trailingText}`));
    } else {
      meta.replaceChildren(status);
    }
  }

  function appendCodeTokens(target: HTMLElement, tokens: readonly CodeToken[]): void {
    for (const token of tokens) {
      if (!token.scope) {
        target.append(document.createTextNode(token.text));
        continue;
      }
      const span = document.createElement("span");
      span.className = `code-token-${token.scope}`;
      span.textContent = token.text;
      target.append(span);
    }
  }

  function createToolSection(
    _label: string,
    text: string,
    kind: "arguments" | "output",
    toolName = "",
  ): HTMLElement {
    const section = document.createElement("div");
    section.className = `conversation-view-tool-section ${kind}`;

    if (kind === "arguments") {
      for (const part of toolArgumentCode(toolName, text)) {
        const pre = document.createElement("pre");
        pre.className = "conversation-view-tool-code";
        const lines = highlightCodeLines(part.text, part.language);
        lines.forEach((tokens, index) => {
          if (index > 0) pre.append(document.createTextNode("\n"));
          appendCodeTokens(pre, tokens);
        });
        section.append(pre);
      }
      return section;
    }

    const pre = document.createElement("pre");
    pre.className = "conversation-view-tool-code";
    pre.textContent = text;

    section.append(pre);
    return section;
  }


  function appendCodemodeDetail(
    body: HTMLElement,
    block: ToolConversationBlock,
    presentation: CodemodePresentation,
    failed: boolean,
  ): void {
    const container = document.createElement("div");
    container.className = "conversation-view-codemode";

    if (presentation.script) {
      container.append(createCodemodeScriptCard(block, presentation.script, presentation));
    } else if (block.status === "preparing") {
      container.append(createToolHint("正在生成脚本"));
    } else if (presentation.calls.length === 0 && !presentation.output) {
      container.append(createToolHint("脚本参数不完整"));
    }

    if (presentation.calls.length > 0) {
      container.append(createCodemodeCallsCard(block, presentation));
    }

    if (presentation.output) {
      container.append(createCodemodeOutputCard(block, presentation.output, presentation.fullOutputPath, failed));
    } else if (block.status === "running" && presentation.calls.length === 0) {
      container.append(createToolHint("脚本正在运行"));
    } else if (block.status === "pending") {
      container.append(createToolHint("等待执行脚本"));
    }

    if (container.childElementCount > 0) {
      body.append(container);
    }
  }

  function createCodemodeScriptCard(
    block: ToolConversationBlock,
    script: CodemodeScriptPreview,
    presentation: CodemodePresentation,
  ): HTMLElement {
    const expanded = isCodemodeSectionExpanded(block, "script");
    const card = document.createElement("div");
    card.className = `conversation-view-codemode-card script${expanded ? "" : " collapsed"}`;

    const header = document.createElement("button");
    header.type = "button";
    header.className = "conversation-view-codemode-header interactive";
    header.setAttribute("aria-expanded", expanded ? "true" : "false");
    header.addEventListener("click", () => toggleCodemodeSection(block, "script"));

    const titleGroup = document.createElement("span");
    titleGroup.className = "conversation-view-codemode-title-group";

    const chevron = document.createElement("span");
    chevron.className = "conversation-view-codemode-chevron";
    chevron.append(createIcon("chevron-right"));
    chevron.setAttribute("aria-hidden", "true");

    const title = document.createElement("span");
    title.className = "conversation-view-codemode-title";
    title.textContent = "脚本";

    const count = document.createElement("span");
    count.className = "conversation-view-codemode-count";
    count.textContent = `${script.totalLines} 行`;
    titleGroup.append(chevron, title, count);

    if (script.optionsSummary) {
      const chip = document.createElement("span");
      chip.className = "conversation-view-codemode-chip options";
      chip.textContent = script.optionsSummary;
      titleGroup.append(chip);
    }

    if (presentation.calls.length === 0 && presentation.inferredTools.length > 0) {
      const visibleTools = presentation.inferredTools.slice(0, 4);
      for (const toolName of visibleTools) {
        const chip = document.createElement("span");
        chip.className = "conversation-view-codemode-chip";
        chip.textContent = toolName;
        titleGroup.append(chip);
      }
      if (presentation.inferredTools.length > visibleTools.length) {
        const moreChip = document.createElement("span");
        moreChip.className = "conversation-view-codemode-chip";
        moreChip.textContent = `+${presentation.inferredTools.length - visibleTools.length}`;
        titleGroup.append(moreChip);
      }
    }

    const action = document.createElement("span");
    action.className = "conversation-view-codemode-toggle";
    action.textContent = expanded
      ? "收起脚本"
      : script.truncated
        ? `展开全部（${script.totalLines} 行）`
        : "展开脚本";

    header.append(titleGroup, action);
    card.append(header);

    if (!expanded) return card;

    const code = document.createElement("div");
    code.className = "conversation-view-codemode-code expanded";
    const scriptLines = script.fullLines.map((lineText) => lineText || " ");
    const highlighted = highlightCodeLines(scriptLines.join("\n"), "typescript");
    scriptLines.forEach((_, index) => {
      const line = document.createElement("div");
      line.className = "conversation-view-codemode-line";

      const number = document.createElement("span");
      number.className = "conversation-view-codemode-line-number";
      number.textContent = String(index + 1);

      const text = document.createElement("code");
      text.className = "conversation-view-codemode-line-text";
      appendCodeTokens(text, highlighted[index] ?? []);

      line.append(number, text);
      code.append(line);
    });

    card.append(code);
    return card;
  }

  function createCodemodeCallsCard(
    block: ToolConversationBlock,
    presentation: CodemodePresentation,
  ): HTMLElement {
    const calls = presentation.calls;
    const expanded = isCodemodeSectionExpanded(block, "calls");
    const hasOverflow = calls.length > CODEMODE_CALLS_PREVIEW_COUNT;
    const failedCount = calls.filter((call) => call.status === "error").length;

    const card = document.createElement("div");
    card.className = "conversation-view-codemode-card calls";

    const header = document.createElement("div");
    header.className = "conversation-view-codemode-header";

    const titleGroup = document.createElement("div");
    titleGroup.className = "conversation-view-codemode-title-group";

    const title = document.createElement("span");
    title.className = "conversation-view-codemode-title";
    title.textContent = "嵌套调用";

    const count = document.createElement("span");
    count.className = "conversation-view-codemode-count";
    count.textContent = `${calls.length} 次${failedCount > 0 ? ` · ${failedCount} 失败` : ""}`;
    titleGroup.append(title, count);

    if (presentation.totalCost) {
      const costChip = document.createElement("span");
      costChip.className = "conversation-view-codemode-chip";
      costChip.textContent = formatCodemodeCost(presentation.totalCost);
      titleGroup.append(costChip);
    }

    header.append(titleGroup);

    if (hasOverflow) {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "conversation-view-codemode-toggle";
      toggle.textContent = expanded ? "收起调用" : `展开全部（${calls.length} 次）`;
      toggle.addEventListener("click", () => toggleCodemodeSection(block, "calls"));
      header.append(toggle);
    }

    const list = document.createElement("div");
    list.className = "conversation-view-codemode-calls";
    const showTail = hasOverflow && !expanded && block.status === "running";
    const visibleCalls = !hasOverflow || expanded
      ? calls
      : showTail
        ? calls.slice(-CODEMODE_CALLS_PREVIEW_COUNT)
        : calls.slice(0, CODEMODE_CALLS_PREVIEW_COUNT);
    const hiddenCount = calls.length - visibleCalls.length;

    if (showTail && hiddenCount > 0) {
      const earlier = document.createElement("button");
      earlier.type = "button";
      earlier.className = "conversation-view-codemode-more top";
      earlier.textContent = `展开更早的 ${hiddenCount} 次调用`;
      earlier.addEventListener("click", () => toggleCodemodeSection(block, "calls"));
      list.append(earlier);
    }

    for (const call of visibleCalls) {
      if (call.toolBlock) {
        list.append(cachedBlockNode(call.toolBlock));
      } else {
        list.append(createCodemodeCallRow(call));
      }
    }

    card.append(header, list);

    if (!showTail && hiddenCount > 0) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "conversation-view-codemode-more";
      more.textContent = `展开剩余 ${hiddenCount} 次调用`;
      more.addEventListener("click", () => toggleCodemodeSection(block, "calls"));
      card.append(more);
    }

    return card;
  }

  function createCodemodeCallRow(call: CodemodeNestedCall): HTMLElement {
    const row = document.createElement("div");
    row.className = `conversation-view-codemode-call ${call.status}`;

    const main = document.createElement("div");
    main.className = "conversation-view-codemode-call-main";

    const status = document.createElement("span");
    status.className = "conversation-view-codemode-call-status";
    status.textContent = codemodeCallStatusGlyph(call.status);
    status.setAttribute("aria-hidden", "true");

    const name = document.createElement("span");
    name.className = "conversation-view-codemode-call-name";
    name.textContent = call.name;

    const args = document.createElement("span");
    args.className = "conversation-view-codemode-call-args";
    args.textContent = call.argsSummary;
    if (call.rawArgs) args.title = call.rawArgs;

    const metaParts: string[] = [];
    if (call.durationMs !== undefined) metaParts.push(formatDuration(call.durationMs));
    if (call.cost !== undefined) metaParts.push(formatCodemodeCost(call.cost));

    const meta = document.createElement("span");
    meta.className = "conversation-view-codemode-call-meta";
    meta.textContent = metaParts.join(" · ");

    main.append(status, name, args, meta);
    row.append(main);

    if (call.error) {
      const error = document.createElement("div");
      error.className = "conversation-view-codemode-call-error";
      error.textContent = call.error;
      row.append(error);
    }

    return row;
  }

  function createCodemodeOutputCard(
    block: ToolConversationBlock,
    output: CodemodeOutputPreview,
    fullOutputPath: string | undefined,
    failed: boolean,
  ): HTMLElement {
    const expanded = isCodemodeSectionExpanded(block, "output");
    const card = document.createElement("div");
    card.className = `conversation-view-codemode-card output${failed ? " error" : ""}`;

    const header = document.createElement("div");
    header.className = "conversation-view-codemode-header";

    const titleGroup = document.createElement("div");
    titleGroup.className = "conversation-view-codemode-title-group";

    const title = document.createElement("span");
    title.className = "conversation-view-codemode-title";
    title.textContent = failed ? "错误输出" : "输出";

    const count = document.createElement("span");
    count.className = "conversation-view-codemode-count";
    count.textContent = `${output.totalLines} 行`;
    titleGroup.append(title, count);
    header.append(titleGroup);

    if (output.truncated) {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "conversation-view-codemode-toggle";
      toggle.textContent = expanded ? "收起输出" : `展开全部（${output.totalLines} 行）`;
      toggle.addEventListener("click", () => toggleCodemodeSection(block, "output"));
      header.append(toggle);
    }

    const pre = document.createElement("pre");
    pre.className = `conversation-view-codemode-output-text${expanded ? " expanded" : ""}`;
    pre.textContent = expanded ? output.fullText : output.previewText;

    card.append(header, pre);

    if (output.truncated && !expanded) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "conversation-view-codemode-more";
      more.textContent = output.hiddenLines > 0
        ? `展开剩余 ${output.hiddenLines} 行输出`
        : "展开完整输出";
      more.addEventListener("click", () => toggleCodemodeSection(block, "output"));
      card.append(more);
    }

    if (fullOutputPath) {
      const spill = document.createElement("div");
      spill.className = "conversation-view-codemode-spill";
      spill.textContent = `完整输出：${fullOutputPath}`;
      spill.title = fullOutputPath;
      card.append(spill);
    }

    return card;
  }

  function codemodeSectionKey(block: ToolConversationBlock, section: CodemodeSectionKind): string {
    return `${currentSessionId}:${block.id}:${section}`;
  }

  function isCodemodeSectionExpanded(block: ToolConversationBlock, section: CodemodeSectionKind): boolean {
    return codemodeSectionOverrides.get(codemodeSectionKey(block, section)) ?? false;
  }

  function toggleCodemodeSection(block: ToolConversationBlock, section: CodemodeSectionKind): void {
    const key = codemodeSectionKey(block, section);
    codemodeSectionOverrides.set(key, !isCodemodeSectionExpanded(block, section));
    const record = blockNodes.get(block.id);
    if (!record || record.kind !== "tool") {
      render(currentState);
      return;
    }
    updateToolBlockView(record, record.block);
    updateScrollbar();
  }

  function createToolFilePath(relativePath: string, rawPath: string): HTMLElement {
    const path = document.createElement("div");
    path.className = "conversation-view-tool-file-path";
    path.textContent = relativePath;
    path.title = rawPath;
    return path;
  }

  function createFileChangeDetail(change: ToolFileChange): HTMLElement {
    const container = document.createElement("div");
    container.className = "conversation-view-file-change";

    const code = document.createElement("div");
    code.className = "conversation-view-diff-code";
    const language = detectCodeLanguage(change.path);
    const diffLines = change.operations.map((operation) => operation.text || " ");
    const highlighted = highlightCodeLines(diffLines.join("\n"), language);
    change.operations.forEach((operation, index) => {
      const line = document.createElement("div");
      line.className = `conversation-view-diff-line ${operation.type}`;

      const number = document.createElement("span");
      number.className = "conversation-view-diff-number";
      number.textContent = String(operation.number);

      const marker = document.createElement("span");
      marker.className = "conversation-view-diff-marker";
      marker.textContent = operation.type === "add" ? "+" : operation.type === "remove" ? "-" : " ";

      const text = document.createElement("code");
      text.className = "conversation-view-diff-text";
      appendCodeTokens(text, highlighted[index] ?? []);

      line.append(number, marker, text);
      code.append(line);
    });

    container.append(code);
    return container;
  }

  function createToolHint(text: string): HTMLElement {
    const hint = document.createElement("div");
    hint.className = "conversation-view-tool-hint";
    hint.textContent = text;
    return hint;
  }

  function toggleBlock(block: ConversationBlock, expanded: boolean): void {
    expandedOverrides.set(expansionKey(block), expanded);
    const record = blockNodes.get(block.id);
    if (!record || record.kind === "text") {
      render(currentState);
      return;
    }
    record.revision = blockNodeRevision(block);
    setTraceDrawerExpanded(record.drawer, expanded);
    if (record.kind === "thinking") syncThinkingPreview(record, expanded);
    updateScrollbar();
  }

  function toggleRun(run: ConversationRun, expanded: boolean): void {
    runExpansionOverrides.set(runExpansionKey(run), expanded);
    const record = runNodes.get(run.key);
    if (!record) {
      render(currentState);
      return;
    }
    record.revision = runNodeRevision(run);
    setTraceDrawerExpanded(record.process, expanded);
    updateScrollbar();
  }

  function isRunExpanded(run: ConversationRun): boolean {
    return runExpansionOverrides.get(runExpansionKey(run)) ?? automaticRunExpanded(run);
  }

  function automaticRunExpanded(run: ConversationRun): boolean {
    return runExpansionStatus(run) !== "completed";
  }

  function runExpansionStatus(run: ConversationRun): ConversationRoundStatus {
    if (run.round) return run.round.status;
    if (run.entries.some((entry) => entry.status === "streaming")) return "active";
    if (run.entries.some((entry) => entry.status === "error")) return "error";
    if (run.entries.some((entry) => entry.status === "stopped")) return "stopped";
    return "completed";
  }

  function runExpansionKey(run: ConversationRun): string {
    return `${currentSessionId}:${run.key}:${runExpansionStatus(run)}`;
  }

  function isExpanded(block: ConversationBlock, automatic: boolean): boolean {
    return expandedOverrides.get(expansionKey(block)) ?? automatic;
  }

  function expansionKey(block: ConversationBlock): string {
    return `${currentSessionId}:${block.id}`;
  }

  function ensureToolClock(): void {
    if (toolClockTimer !== undefined) return;
    if (!element.querySelector(".conversation-view-tool.running")) return;
    toolClockTimer = window.setTimeout(() => {
      toolClockTimer = undefined;
      updateRunningToolClocks();
      ensureToolClock();
    }, 1000);
  }

  function updateRunningToolClocks(): void {
    const now = Date.now();
    for (const toggle of element.querySelectorAll<HTMLElement>(
      ".conversation-view-tool.running .conversation-view-trace-toggle[data-started-at]",
    )) {
      const startedAt = Number(toggle.dataset.startedAt);
      if (!Number.isFinite(startedAt)) continue;
      const meta = toggle.querySelector<HTMLElement>(".conversation-view-trace-meta");
      if (!meta) continue;
      const prefix = toggle.dataset.clockPrefix ?? "";
      const elapsed = formatDuration(Math.max(0, now - startedAt));
      meta.textContent = prefix ? `${prefix} · ${elapsed}` : elapsed;
    }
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

function runErrorMessages(run: ConversationRun, split: ConversationRunSplit): string[] {
  const errorMessages: string[] = [];
  if (run.round) {
    if (split.terminalErrorMessage) errorMessages.push(split.terminalErrorMessage);
  } else {
    for (const entry of run.entries) {
      if (entry.errorMessage && !errorMessages.includes(entry.errorMessage)) errorMessages.push(entry.errorMessage);
    }
  }
  return errorMessages;
}

function contentSignature(entries: readonly ConversationEntry[]): string {
  return entries
    .map((entry) => {
      const blockCount = entry.kind === "assistant" ? entry.blocks.length : 0;
      const round = entry.round ? `${entry.round.id}:${entry.round.status}` : "";
      return `${entry.kind}:${entry.id}:${entry.revision}:${blockCount}:${round}`;
    })
    .join("|");
}

function thinkingMeta(block: ThinkingConversationBlock): string {
  const parts: string[] = [];
  if (block.durationMs !== undefined) parts.push(formatDuration(block.durationMs));
  if (block.reasoningTokens !== undefined) parts.push(`${formatTokenCount(block.reasoningTokens)}\u00A0tokens`);
  return parts.join(" · ");
}

function formatTokenCount(count: number): string {
  return Math.round(count).toLocaleString("zh-CN");
}

function thinkingText(block: ThinkingConversationBlock): string {
  if (block.text) return block.text;
  if (block.redacted) return "模型隐藏了这段思考内容。";
  if (block.streaming) return "正在接收思考内容。";
  return "没有思考内容。";
}

function thinkingPreviewText(block: ThinkingConversationBlock): string {
  const compact = block.text.replace(/\s+/g, " ").trim();
  return compact.slice(-120);
}

function codemodeCallStatusGlyph(status: CodemodeNestedCall["status"]): string {
  switch (status) {
    case "running":
      return "…";
    case "ok":
      return "✓";
    case "error":
      return "✗";
    case "cancelled":
      return "⊘";
  }
}

function toolStatusLabel(block: ToolConversationBlock): string {
  switch (block.status) {
    case "preparing":
      return "正在准备";
    case "pending":
      return "等待执行";
    case "running":
      return "正在运行";
    case "completed":
      return "已完成";
    case "failed":
      return "失败";
    case "stopped":
      return "已停止";
    default:
      return block.status;
  }
}

function toolTarget(block: ToolConversationBlock): string {
  const text = block.argumentsText.trim();
  if (!text.startsWith("{")) return "";
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    for (const key of ["path", "filePath", "file", "command", "cmd", "query", "pattern", "url", "cwd"]) {
      const target = value[key];
      if (typeof target === "string" && target.trim()) return shortenTarget(target);
      if (Array.isArray(target) && target.every((item) => typeof item === "string")) {
        const joined = target.join(" ").trim();
        if (joined) return shortenTarget(joined);
      }
    }
  } catch {}
  return "";
}

function shortenTarget(value: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= 72) return compact;
  return `${compact.slice(0, 69)}...`;
}

function toolTimingText(block: ToolConversationBlock): string {
  if (block.durationMs !== undefined) return formatDuration(block.durationMs);
  if (block.status === "running" && block.startedAt) {
    const startedAt = Date.parse(block.startedAt);
    if (Number.isFinite(startedAt)) return formatDuration(Math.max(0, Date.now() - startedAt));
  }
  if (block.startedAt && block.endedAt) {
    const startedAt = Date.parse(block.startedAt);
    const endedAt = Date.parse(block.endedAt);
    if (Number.isFinite(startedAt) && Number.isFinite(endedAt) && endedAt >= startedAt) {
      return formatDuration(endedAt - startedAt);
    }
  }
  return "";
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) return `${Math.round(durationMs)} 毫秒`;
  return `${(durationMs / 1000).toFixed(1)} 秒`;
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
