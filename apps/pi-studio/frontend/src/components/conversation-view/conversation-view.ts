import "./conversation-view.css";

import { requiredElement } from "../../lib/dom";
import { createIcon } from "../icon/icon";
import { createPiLogo } from "../pi-logo/pi-logo";
import type { Session } from "../../models/session";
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
import { stateLabel } from "../../state/sessions";
import { renderMarkdown } from "./markdown";

export type ConversationViewState = {
  session: Session | undefined;
  presetName?: string;
  entries: readonly ConversationEntry[];
  loading?: boolean;
  error?: string;
};

export type ConversationViewCallbacks = {
  onRetry?(sessionId: string): void;
};

export type ConversationView = {
  element: HTMLElement;
  render(state: ConversationViewState): void;
};

type EntryNode = {
  node: HTMLElement;
  revision: number;
};

type TraceToggleView = {
  button: HTMLButtonElement;
  label: HTMLSpanElement;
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
  run: ConversationRun;
};

type BlockNode =
  | {
      kind: "thinking";
      node: HTMLElement;
      revision: number;
      drawer: TraceDrawerView;
      block: ThinkingConversationBlock;
    }
  | {
      kind: "tool";
      node: HTMLElement;
      revision: number;
      drawer: TraceDrawerView;
      block: ToolConversationBlock;
    }
  | {
      kind: "text";
      node: HTMLElement;
      revision: number;
    };

type ScrollMemory = {
  top: number;
  stick: boolean;
};

const stickToBottomDistance = 72;
const showBottomButtonDistance = 160;

export function createConversationView(callbacks: ConversationViewCallbacks = {}): ConversationView {
  const element = document.createElement("section");
  element.className = "conversation-view";
  element.setAttribute("aria-label", "会话内容");
  element.innerHTML = `
    <header class="conversation-view-header">
      <div class="conversation-view-heading">
        <strong class="conversation-view-title">选择一个会话</strong>
        <div class="conversation-view-meta">
          <span class="conversation-view-workspace">
            <span class="conversation-view-workspace-icon" aria-hidden="true" hidden></span>
            <span class="conversation-view-path">创建或选择一个会话开始工作。</span>
          </span>
          <span class="conversation-view-preset" hidden>
            <span class="conversation-view-preset-icon" aria-hidden="true"></span>
            <span class="conversation-view-preset-name"></span>
          </span>
        </div>
      </div>
      <div class="conversation-view-badges" hidden>
        <span class="conversation-view-state"></span>
      </div>
    </header>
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
    </div>
    <button class="conversation-view-bottom-button" type="button" hidden>回到底部</button>
  `;

  const title = requiredElement<HTMLElement>(element, ".conversation-view-title");
  const workspace = requiredElement<HTMLElement>(element, ".conversation-view-workspace");
  const workspaceIcon = requiredElement<HTMLElement>(element, ".conversation-view-workspace-icon");
  const path = requiredElement<HTMLElement>(element, ".conversation-view-path");
  const preset = requiredElement<HTMLElement>(element, ".conversation-view-preset");
  const presetIcon = requiredElement<HTMLElement>(element, ".conversation-view-preset-icon");
  const presetName = requiredElement<HTMLElement>(element, ".conversation-view-preset-name");
  const badges = requiredElement<HTMLElement>(element, ".conversation-view-badges");
  const stateBadge = requiredElement<HTMLElement>(element, ".conversation-view-state");

  workspaceIcon.append(createIcon("folder"));
  presetIcon.append(createIcon("wrench"));
  const recovery = requiredElement<HTMLDivElement>(element, ".conversation-view-recovery");
  const recoveryDetail = requiredElement<HTMLDivElement>(element, ".conversation-view-recovery-detail");
  const scrollArea = requiredElement<HTMLDivElement>(element, ".conversation-view-scroll-area");
  const scroller = requiredElement<HTMLDivElement>(element, ".conversation-view-scroll");
  const scrollbarTrack = requiredElement<HTMLDivElement>(element, ".conversation-view-scrollbar");
  const scrollbarThumb = requiredElement<HTMLDivElement>(element, ".conversation-view-scrollbar-thumb");
  const empty = requiredElement<HTMLDivElement>(element, ".conversation-view-empty");
  const items = requiredElement<HTMLDivElement>(element, ".conversation-view-items");
  const bottomButton = requiredElement<HTMLButtonElement>(element, ".conversation-view-bottom-button");

  const entryNodes = new Map<string, EntryNode>();
  const runNodes = new Map<string, RunNode>();
  const blockNodes = new Map<string, BlockNode>();
  const expandedOverrides = new Map<string, boolean>();
  const runExpansionOverrides = new Map<string, boolean>();
  const scrollMemory = new Map<string, ScrollMemory>();
  const contentSignatures = new Map<string, string>();
  const unreadSessions = new Set<string>();
  let currentState: ConversationViewState = { session: undefined, entries: [] };
  let currentSessionId = "";
  let stickToBottom = true;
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
    stickToBottom = distanceToBottom() < stickToBottomDistance;
    if (currentSessionId && !currentState.loading) rememberScroll(currentSessionId);
    if (stickToBottom && currentSessionId) unreadSessions.delete(currentSessionId);
    updateBottomButton();
    updateScrollbar();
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
      updateScrollbar();
    });
    resizeObserver.observe(scroller);
    resizeObserver.observe(items);
  }

  bottomButton.addEventListener("click", () => {
    stickToBottom = true;
    if (currentSessionId) unreadSessions.delete(currentSessionId);
    scroller.scrollTop = scroller.scrollHeight;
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
    }
    currentState = state;

    renderHeader(state.session, state.presetName);
    renderRecoveryBanner(state.session);
    renderEntries(state.session, state.entries);
    noteContentSignature(state.entries);
    applyScrollPosition();
    updateScrollbar();
    ensureToolClock();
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
    const distance = currentSessionId ? distanceToBottom() : 0;
    const visible = distance > showBottomButtonDistance;
    bottomButton.hidden = !visible;
    if (!visible || !currentSessionId) return;
    const unread = unreadSessions.has(currentSessionId);
    bottomButton.textContent = unread ? "新内容，回到底部 ↓" : "回到底部 ↓";
    bottomButton.classList.toggle("unread", unread);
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

  function renderHeader(session: Session | undefined, resolvedPresetName?: string): void {
    const titleText = session ? session.name || "未命名会话" : "选择一个会话";
    title.textContent = titleText;
    title.title = session ? titleText : "";
    workspaceIcon.hidden = !session?.projectPath;
    path.textContent = session?.projectPath ?? "创建或选择一个会话开始工作。";
    workspace.title = session?.projectPath ?? "";

    const presetText = session ? (resolvedPresetName ?? "").trim() : "";
    preset.hidden = presetText.length === 0;
    if (presetText.length > 0) {
      presetName.textContent = presetText;
      preset.title = session?.tools?.length
        ? `${presetText} · ${session.tools.join(", ")}`
        : presetText;
    } else {
      presetName.textContent = "";
      preset.title = "";
    }

    const showState = Boolean(session) && session!.state !== "running";
    badges.hidden = !showState;
    stateBadge.hidden = !showState;
    if (showState && session) {
      stateBadge.textContent = stateLabel(session.state);
      stateBadge.className = `conversation-view-state ${session.state}`;
    }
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
    } else if (record.revision !== entry.revision) {
      const nextNode = renderStandaloneEntry(entry);
      record.node.replaceWith(nextNode);
      record.node = nextNode;
      record.revision = entry.revision;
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
    } else if (record.revision !== revision) {
      updateRunView(record, run, revision);
    } else {
      record.run = run;
    }
    return record.node;
  }

  function cachedBlockNode(block: ConversationBlock): HTMLElement {
    let record = blockNodes.get(block.id);
    if (!record || record.kind !== block.kind) {
      const created = createBlockNode(block);
      if (record) record.node.replaceWith(created.node);
      record = created;
      blockNodes.set(block.id, record);
    } else if (record.revision !== block.revision) {
      updateBlockNode(record, block);
    } else if (record.kind === "thinking" && block.kind === "thinking") {
      record.block = block;
    } else if (record.kind === "tool" && block.kind === "tool") {
      record.block = block;
    }
    return record.node;
  }

  function runNodeRevision(run: ConversationRun): string {
    return `${conversationRunRevision(run)}:${isRunExpanded(run)}`;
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
      run: initialRun,
    };
    record.process.toggle.label.textContent = "工作过程";
    record.process.section.hidden = true;
    record.finalBlocks.className = "conversation-view-final-blocks";
    record.feedback.className = "conversation-view-run-feedback";

    body.append(waiting, record.process.section, record.finalBlocks, record.feedback);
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
      const desiredProcessNodes: HTMLElement[] = [];
      for (const entry of run.orderedEntries) {
        if (entry.kind === "notice") {
          if (processNotices.has(entry)) desiredProcessNodes.push(cachedEntryNode(entry));
          continue;
        }
        for (const block of entry.blocks) {
          if (processBlocks.has(block)) desiredProcessNodes.push(cachedBlockNode(block));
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
        return { kind: "text", node: renderTextBlock(block), revision: block.revision };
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
      record.revision = block.revision;
    }
  }

  function createThinkingBlockView(initialBlock: ThinkingConversationBlock): Extract<BlockNode, { kind: "thinking" }> {
    const drawer = createTraceDrawer({
      bodyClassName: "conversation-view-thinking-body",
      onToggle: () => toggleBlock(record.block, !isExpanded(record.block, record.block.streaming)),
    });
    const record: Extract<BlockNode, { kind: "thinking" }> = {
      kind: "thinking",
      node: drawer.section,
      revision: initialBlock.revision,
      drawer,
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
    record.revision = block.revision;
    record.node.className = `conversation-view-thinking${block.streaming ? " streaming" : ""}`;
    record.drawer.toggle.label.textContent = block.streaming ? "正在思考" : "思考完成";
    record.drawer.toggle.meta.textContent = block.streaming ? "接收中" : thinkingMeta(block);
    setTraceDrawerExpanded(record.drawer, isExpanded(block, block.streaming));
    record.drawer.body.textContent = thinkingText(block);
  }

  function renderTextBlock(block: TextConversationBlock): HTMLElement {
    const container = document.createElement("div");
    container.className = `conversation-view-text${block.streaming ? " streaming" : ""}`;

    const content = document.createElement("div");
    content.className = "conversation-view-text-content";
    if (block.text) {
      content.append(renderMarkdown(block.text));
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
    return (
      block.status === "preparing" ||
      block.status === "pending" ||
      block.status === "running" ||
      block.status === "failed" ||
      block.status === "stopped"
    );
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
      revision: initialBlock.revision,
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
    record.revision = block.revision;
    record.node.className = `conversation-view-tool ${block.status}`;

    const metaParts = [toolStatusLabel(block)];
    const target = toolTarget(block);
    if (target) metaParts.push(target);
    const timing = toolTimingText(block);
    const metaText = timing ? [...metaParts, timing].join(" · ") : metaParts.join(" · ");

    record.drawer.toggle.label.textContent = block.name || "tool";
    record.drawer.toggle.meta.textContent = metaText;
    record.drawer.toggle.button.title = block.toolCallId ?? "";

    const startedAt = block.status === "running" && block.startedAt ? Date.parse(block.startedAt) : NaN;
    if (Number.isFinite(startedAt)) {
      record.drawer.toggle.button.dataset.startedAt = String(startedAt);
      record.drawer.toggle.button.dataset.clockPrefix = metaParts.join(" · ");
    } else {
      delete record.drawer.toggle.button.dataset.startedAt;
      delete record.drawer.toggle.button.dataset.clockPrefix;
    }

    setTraceDrawerExpanded(record.drawer, isExpanded(block, isToolAutoExpanded(block)));

    const body = record.drawer.body;
    body.replaceChildren();
    if (block.argumentsText) {
      body.append(createToolSection("参数", block.argumentsText, "arguments"));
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

    const meta = document.createElement("span");
    meta.className = "conversation-view-trace-meta";

    const chevron = document.createElement("span");
    chevron.className = "conversation-view-trace-chevron";
    chevron.append(createIcon("chevron-right"));
    chevron.setAttribute("aria-hidden", "true");

    button.append(icon, label, chevron, meta);
    return { button, label, meta };
  }

  function createToolSection(label: string, text: string, kind: "arguments" | "output"): HTMLElement {
    const section = document.createElement("div");
    section.className = `conversation-view-tool-section ${kind}`;

    const heading = document.createElement("div");
    heading.className = "conversation-view-tool-section-label";
    heading.textContent = label;

    const pre = document.createElement("pre");
    pre.className = "conversation-view-tool-code";
    pre.textContent = text;

    section.append(heading, pre);
    return section;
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
    setTraceDrawerExpanded(record.drawer, expanded);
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
  if (block.reasoningTokens !== undefined) parts.push(`${formatTokenCount(block.reasoningTokens)} tokens`);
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
