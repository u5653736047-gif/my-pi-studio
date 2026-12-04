import "./conversation-view.css";

import { requiredElement } from "../../lib/dom";
import type { Session } from "../../models/session";
import type {
  AssistantConversationEntry,
  ConversationBlock,
  ConversationEntry,
  NoticeConversationEntry,
  TextConversationBlock,
  ThinkingConversationBlock,
  ToolConversationBlock,
  UserConversationEntry,
} from "../../state/conversation";
import { stateLabel } from "../../state/sessions";
import { renderMarkdown } from "./markdown";

export type ConversationViewState = {
  session: Session | undefined;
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
        <span class="conversation-view-path">创建或选择一个会话开始工作。</span>
      </div>
      <div class="conversation-view-badges">
        <span class="conversation-view-model"></span>
        <span class="conversation-view-state"></span>
      </div>
    </header>
    <div class="conversation-view-scroll">
      <div class="conversation-view-empty"></div>
      <div class="conversation-view-items"></div>
    </div>
    <button class="conversation-view-bottom-button" type="button" hidden>回到底部</button>
  `;

  const title = requiredElement<HTMLElement>(element, ".conversation-view-title");
  const path = requiredElement<HTMLElement>(element, ".conversation-view-path");
  const badges = requiredElement<HTMLElement>(element, ".conversation-view-badges");
  const model = requiredElement<HTMLElement>(element, ".conversation-view-model");
  const stateBadge = requiredElement<HTMLElement>(element, ".conversation-view-state");
  const scroller = requiredElement<HTMLDivElement>(element, ".conversation-view-scroll");
  const empty = requiredElement<HTMLDivElement>(element, ".conversation-view-empty");
  const items = requiredElement<HTMLDivElement>(element, ".conversation-view-items");
  const bottomButton = requiredElement<HTMLButtonElement>(element, ".conversation-view-bottom-button");

  const entryNodes = new Map<string, EntryNode>();
  const expandedOverrides = new Map<string, boolean>();
  const scrollMemory = new Map<string, ScrollMemory>();
  const contentSignatures = new Map<string, string>();
  const unreadSessions = new Set<string>();
  let currentState: ConversationViewState = { session: undefined, entries: [] };
  let currentSessionId = "";
  let stickToBottom = true;
  let toolClockTimer: number | undefined;

  scroller.addEventListener("scroll", () => {
    stickToBottom = distanceToBottom() < stickToBottomDistance;
    if (currentSessionId && !currentState.loading) rememberScroll(currentSessionId);
    if (stickToBottom && currentSessionId) unreadSessions.delete(currentSessionId);
    updateBottomButton();
  });

  bottomButton.addEventListener("click", () => {
    stickToBottom = true;
    if (currentSessionId) unreadSessions.delete(currentSessionId);
    scroller.scrollTop = scroller.scrollHeight;
    if (currentSessionId) rememberScroll(currentSessionId);
    updateBottomButton();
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

    renderHeader(state.session);
    renderEntries(state.session, state.entries);
    noteContentSignature(state.entries);
    applyScrollPosition();
    ensureToolClock();
  }

  function rememberScroll(sessionId: string): void {
    scrollMemory.set(sessionId, {
      top: scroller.scrollTop,
      stick: stickToBottom,
    });
  }

  function clearEntryNodes(): void {
    for (const record of entryNodes.values()) record.node.remove();
    entryNodes.clear();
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

  function renderHeader(session: Session | undefined): void {
    title.textContent = session ? session.name || "未命名会话" : "选择一个会话";
    path.textContent = session?.projectPath ?? "创建或选择一个会话开始工作。";
    path.title = session?.projectPath ?? "";
    badges.hidden = !session;
    if (!session) return;
    model.textContent = session.model || "未知模型";
    stateBadge.textContent = stateLabel(session.state);
    stateBadge.className = `conversation-view-state ${session.state}`;
  }

  function renderEntries(session: Session | undefined, entries: readonly ConversationEntry[]): void {
    renderEmpty(session, entries);

    const visibleIds = new Set<string>();
    for (const entry of entries) {
      visibleIds.add(entry.id);
      let record = entryNodes.get(entry.id);
      if (!record) {
        record = { node: renderEntry(entry), revision: entry.revision };
        entryNodes.set(entry.id, record);
      } else if (record.revision !== entry.revision) {
        const nextNode = renderEntry(entry);
        record.node.replaceWith(nextNode);
        record.node = nextNode;
        record.revision = entry.revision;
      }
      items.appendChild(record.node);
    }

    for (const [id, record] of entryNodes) {
      if (visibleIds.has(id)) continue;
      record.node.remove();
      entryNodes.delete(id);
    }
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

  function renderEntry(entry: ConversationEntry): HTMLElement {
    switch (entry.kind) {
      case "user":
        return renderUserEntry(entry);
      case "assistant":
        return renderAssistantEntry(entry);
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

  function renderAssistantEntry(entry: AssistantConversationEntry): HTMLElement {
    const article = document.createElement("article");
    article.className = `conversation-view-entry conversation-view-assistant-entry${entry.status === "streaming" ? " streaming" : ""}`;

    const marker = document.createElement("div");
    marker.className = "conversation-view-agent-marker";
    marker.textContent = "π";
    marker.setAttribute("aria-hidden", "true");

    const body = document.createElement("div");
    body.className = "conversation-view-assistant-body";

    if (entry.blocks.length === 0) {
      const waiting = document.createElement("div");
      waiting.className = "conversation-view-waiting";
      const dot = document.createElement("span");
      dot.className = "conversation-view-waiting-dot";
      const text = document.createElement("span");
      text.textContent = entry.status === "streaming" ? "Pi 正在准备回复" : "Pi 没有返回内容";
      waiting.append(dot, text);
      body.append(waiting);
    }

    for (const block of entry.blocks) {
      body.append(renderBlock(entry, block));
    }

    if (entry.errorMessage) {
      const error = document.createElement("div");
      error.className = "conversation-view-inline-error";
      error.textContent = entry.errorMessage;
      body.append(error);
    } else if (entry.status === "stopped") {
      body.append(createTurnStatus("stopped", "已停止，回复可能不完整"));
    } else if (entry.status === "completed") {
      body.append(createTurnStatus("completed", "已完成"));
    }

    article.append(marker, body);
    return article;
  }

  function createTurnStatus(status: "completed" | "stopped", text: string): HTMLElement {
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

  function renderBlock(entry: AssistantConversationEntry, block: ConversationBlock): HTMLElement {
    switch (block.kind) {
      case "thinking":
        return renderThinkingBlock(entry, block);
      case "text":
        return renderTextBlock(block);
      case "tool":
        return renderToolBlock(entry, block);
      default:
        return document.createElement("div");
    }
  }

  function renderThinkingBlock(entry: AssistantConversationEntry, block: ThinkingConversationBlock): HTMLElement {
    const expanded = isExpanded(block, block.streaming);
    const section = document.createElement("section");
    section.className = `conversation-view-thinking${block.streaming ? " streaming" : ""}`;

    const toggle = createTraceToggle({
      expanded,
      label: block.streaming ? "正在思考" : "思考完成",
      meta: block.streaming ? "接收中" : `${block.text.length} 字`,
      onToggle: () => toggleBlock(entry, block, !expanded),
    });

    const body = document.createElement("div");
    body.className = "conversation-view-thinking-body";
    body.hidden = !expanded;
    body.textContent = thinkingText(block);

    section.append(toggle, body);
    return section;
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

  function renderToolBlock(entry: AssistantConversationEntry, block: ToolConversationBlock): HTMLElement {
    const active = block.status === "preparing" || block.status === "pending" || block.status === "running";
    const expanded = isExpanded(block, active || block.status === "failed" || block.status === "stopped");
    const section = document.createElement("section");
    section.className = `conversation-view-tool ${block.status}`;

    const metaParts = [toolStatusLabel(block)];
    const target = toolTarget(block);
    if (target) metaParts.push(target);
    const timing = toolTimingText(block);
    const metaText = timing ? [...metaParts, timing].join(" · ") : metaParts.join(" · ");
    const toggle = createTraceToggle({
      expanded,
      label: block.name || "tool",
      meta: metaText,
      tool: true,
      onToggle: () => toggleBlock(entry, block, !expanded),
    });
    if (block.toolCallId) toggle.title = block.toolCallId;
    if (block.status === "running" && block.startedAt) {
      const startedAt = Date.parse(block.startedAt);
      if (Number.isFinite(startedAt)) {
        toggle.dataset.startedAt = String(startedAt);
        toggle.dataset.clockPrefix = metaParts.join(" · ");
      }
    }

    const body = document.createElement("div");
    body.className = "conversation-view-tool-body";
    body.hidden = !expanded;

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

    section.append(toggle, body);
    return section;
  }

  function createTraceToggle(input: {
    expanded: boolean;
    label: string;
    meta: string;
    tool?: boolean;
    onToggle(): void;
  }): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `conversation-view-trace-toggle${input.tool ? " tool" : ""}`;
    button.setAttribute("aria-expanded", input.expanded ? "true" : "false");
    button.addEventListener("click", input.onToggle);

    const icon = document.createElement("span");
    icon.className = "conversation-view-trace-icon";
    icon.textContent = input.tool ? "⌁" : "✦";
    icon.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "conversation-view-trace-label";
    label.textContent = input.label;

    const meta = document.createElement("span");
    meta.className = "conversation-view-trace-meta";
    meta.textContent = input.meta;

    const chevron = document.createElement("span");
    chevron.className = `conversation-view-trace-chevron${input.expanded ? " expanded" : ""}`;
    chevron.textContent = "›";
    chevron.setAttribute("aria-hidden", "true");

    button.append(icon, label, meta, chevron);
    return button;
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

  function toggleBlock(entry: AssistantConversationEntry, block: ConversationBlock, expanded: boolean): void {
    expandedOverrides.set(expansionKey(block), expanded);
    const record = entryNodes.get(entry.id);
    if (!record) {
      render(currentState);
      return;
    }
    const nextNode = renderEntry(entry);
    record.node.replaceWith(nextNode);
    record.node = nextNode;
    record.revision = entry.revision;
    applyScrollPosition();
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

function contentSignature(entries: readonly ConversationEntry[]): string {
  return entries
    .map((entry) => {
      const blockCount = entry.kind === "assistant" ? entry.blocks.length : 0;
      return `${entry.kind}:${entry.id}:${entry.revision}:${blockCount}`;
    })
    .join("|");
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
