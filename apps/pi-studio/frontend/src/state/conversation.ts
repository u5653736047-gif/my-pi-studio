import type { SessionEvent, SessionMetrics } from "../models/session";

export type ConversationListener = () => void;

export type ToolConversationStatus = "preparing" | "pending" | "running" | "completed" | "failed" | "stopped";

export type AssistantConversationStatus = "streaming" | "completed" | "stopped" | "error";

export type ConversationRoundStatus = "active" | "completed" | "stopped" | "error";

export type ConversationRound = {
  id: string;
  status: ConversationRoundStatus;
};

export type ThinkingConversationBlock = {
  kind: "thinking";
  id: string;
  order: number;
  revision: number;
  text: string;
  streaming: boolean;
  redacted: boolean;
  startedAt?: string;
  lastDeltaAt?: string;
  durationMs?: number;
  reasoningTokens?: number;
};

export type TextConversationBlock = {
  kind: "text";
  id: string;
  order: number;
  revision: number;
  text: string;
  streaming: boolean;
};

export type ToolConversationBlock = {
  kind: "tool";
  id: string;
  order: number;
  revision: number;
  toolCallId: string;
  parentToolCallId?: string;
  name: string;
  argumentsText: string;
  output: string;
  details?: unknown;
  nestedTools?: ToolConversationBlock[];
  status: ToolConversationStatus;
  isError: boolean;
  durationMs?: number;
  startedAt?: string;
  endedAt?: string;
};

export type ConversationBlock = ThinkingConversationBlock | TextConversationBlock | ToolConversationBlock;

export type UserConversationEntry = {
  kind: "user";
  id: string;
  revision: number;
  time: string;
  text: string;
  /** Absolute paths of the images the user pasted with this message. */
  images?: string[];
  round?: ConversationRound;
};

export type AssistantConversationEntry = {
  kind: "assistant";
  id: string;
  revision: number;
  time: string;
  status: AssistantConversationStatus;
  stopReason: string;
  errorMessage: string;
  blocks: ConversationBlock[];
  round?: ConversationRound;
  endedAt?: string;
  piEntryId?: string;
  piMessageTimestamp?: number;
};

export type NoticeConversationEntry = {
  kind: "notice";
  id: string;
  revision: number;
  time: string;
  tone: "info" | "error";
  text: string;
  round?: ConversationRound;
};

export type ConversationEntry = UserConversationEntry | AssistantConversationEntry | NoticeConversationEntry;

type JsonObject = Record<string, unknown>;

type IndexedToolBlock = {
  entry: AssistantConversationEntry;
  block: ToolConversationBlock;
  rootBlock?: ToolConversationBlock;
};

type ConversationProjection = {
  entries: ConversationEntry[];
  activeAssistant?: AssistantConversationEntry;
  lastAssistant?: AssistantConversationEntry;
  activeRound?: ConversationRound;
  metrics?: SessionMetrics;
  toolBlocks: Map<string, IndexedToolBlock>;
};

export class ConversationStore {
  private readonly projections = new Map<string, ConversationProjection>();
  private readonly eventHistory = new Map<string, Map<number, SessionEvent>>();
  private readonly listeners = new Set<ConversationListener>();

  subscribe(listener: ConversationListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  ingest(event: SessionEvent): void {
    if (!event.sessionId) return;
    if (event.sequence > 0) {
      const history = this.historyFor(event.sessionId);
      if (history.has(event.sequence)) return;
      history.set(event.sequence, event);
    }
    applyEvent(this.projectionFor(event.sessionId), event);
    this.notify();
  }

  replaceEvents(sessionId: string, events: SessionEvent[]): void {
    if (!sessionId) return;
    const history = this.historyFor(sessionId);
    for (const event of events) {
      if (event.sequence > 0) history.set(event.sequence, event);
    }
    const projection = createProjection();
    const ordered = [...history.values()].sort((a, b) => a.sequence - b.sequence);
    for (const event of ordered) {
      applyEvent(projection, event);
    }
    this.projections.set(sessionId, projection);
    this.notify();
  }

  entries(sessionId: string): readonly ConversationEntry[] {
    return this.projections.get(sessionId)?.entries ?? [];
  }

  metrics(sessionId: string): SessionMetrics | undefined {
    return this.projections.get(sessionId)?.metrics;
  }

  private projectionFor(sessionId: string): ConversationProjection {
    let projection = this.projections.get(sessionId);
    if (!projection) {
      projection = createProjection();
      this.projections.set(sessionId, projection);
    }
    return projection;
  }

  private historyFor(sessionId: string): Map<number, SessionEvent> {
    let history = this.eventHistory.get(sessionId);
    if (!history) {
      history = new Map<number, SessionEvent>();
      this.eventHistory.set(sessionId, history);
    }
    return history;
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

function createProjection(): ConversationProjection {
  return {
    entries: [],
    toolBlocks: new Map<string, IndexedToolBlock>(),
  };
}

function applyEvent(projection: ConversationProjection, event: SessionEvent): void {
  switch (event.kind) {
    case "user":
      applyUserEvent(projection, event);
      return;
    case "host":
      applyHostEvent(projection, event);
      return;
    case "error":
      applyErrorEvent(projection, event);
      return;
    case "system":
      applySystemEvent(projection, event);
      return;
    case "pi":
      applyPiEvent(projection, event);
      return;
    default:
      return;
  }
}

function applyUserEvent(projection: ConversationProjection, event: SessionEvent): void {
  if (event.name !== "prompt") return;
  const data = asObject(event.data);
  const text = stringField(data, "text").trim();
  if (!text) return;
  const round: ConversationRound = {
    id: `round-${event.sequence}`,
    status: "active",
  };
  projection.activeRound = round;
  const images = stringArrayField(data, "images");
  projection.entries.push({
    kind: "user",
    id: `user-${event.sequence}`,
    revision: 0,
    time: event.time,
    text,
    round,
    ...(images.length > 0 ? { images } : {}),
  });
}

function applyHostEvent(projection: ConversationProjection, event: SessionEvent): void {
  if (event.name === "message_persisted") {
    applyMessagePersisted(projection, event);
    return;
  }
  if (event.name === "session_stats") {
    const metrics = parseSessionMetrics(event.data);
    if (metrics) projection.metrics = metrics;
    return;
  }
  if (event.name !== "prompt_done") return;
  const data = asObject(event.data);
  if (!data) return;
  if (booleanField(data, "success")) {
    const round = projection.activeRound;
    const terminal = round ? terminalAssistantEntry(projection, round) : projection.lastAssistant;
    finishStreaming(projection, "completed");
    const failed = terminal?.status === "error" || terminal?.stopReason === "error" || Boolean(terminal?.errorMessage);
    settleRound(projection, failed ? "error" : "completed");
    return;
  }
  markRunError(projection, event, stringField(data, "error") || "本轮运行失败");
}

function applyMessagePersisted(projection: ConversationProjection, event: SessionEvent): void {
  const data = asObject(event.data);
  if (!data || stringField(data, "role") !== "assistant") return;
  const entryId = stringField(data, "entryId");
  const timestamp = finiteField(data, "timestamp");
  let target: AssistantConversationEntry | undefined;
  if (timestamp !== undefined) {
    for (let index = projection.entries.length - 1; index >= 0; index -= 1) {
      const candidate = projection.entries[index];
      if (candidate?.kind === "assistant" && candidate.piMessageTimestamp === timestamp) {
        target = candidate;
        break;
      }
    }
  }
  target ??= projection.lastAssistant;
  if (!target || (!entryId && timestamp === undefined)) return;
  let changed = false;
  if (entryId && target.piEntryId !== entryId) {
    target.piEntryId = entryId;
    changed = true;
  }
  if (timestamp !== undefined && target.piMessageTimestamp !== timestamp) {
    target.piMessageTimestamp = timestamp;
    changed = true;
  }
  if (changed) target.revision += 1;
}

function applyErrorEvent(projection: ConversationProjection, event: SessionEvent): void {
  const data = asObject(event.data);
  const text = stringField(data, "message") || stringField(data, "error") || "会话发生错误";
  markRunError(projection, event, text);
}

function applySystemEvent(projection: ConversationProjection, event: SessionEvent): void {
  if (event.name === "host_exit" || event.name === "closed") {
    settleProjection(projection, "stopped", event.time);
    return;
  }
  if (event.name !== "model_changed") return;
  const model = stringField(asObject(event.data), "model");
  if (!model) return;
  addNotice(projection, event, "info", `模型已切换为 ${model}`);
}

function markRunError(projection: ConversationProjection, event: SessionEvent, text: string): void {
  const round = projection.activeRound;
  const settled = settleProjection(projection, "error", event.time);
  const target =
    settled.filter((entry) => entry.round === round).at(-1) ??
    (projection.lastAssistant?.status === "error" && projection.lastAssistant.round === round
      ? projection.lastAssistant
      : undefined);
  if (!target) {
    addNotice(projection, event, "error", text, round);
    return;
  }
  target.errorMessage = text;
  target.revision += 1;
}

function applyPiEvent(projection: ConversationProjection, event: SessionEvent): void {
  const data = asObject(event.data);
  if (!data) return;
  switch (event.name) {
    case "message_start":
      applyMessageStart(projection, event, data);
      return;
    case "message_update":
      applyMessageUpdate(projection, event, data);
      return;
    case "message_end":
      applyMessageEnd(projection, event, data);
      return;
    case "tool_execution_start":
      applyToolExecutionStart(projection, event, data);
      return;
    case "tool_execution_update":
      applyToolExecutionUpdate(projection, event, data);
      return;
    case "tool_execution_end":
      applyToolExecutionEnd(projection, event, data);
      return;
    case "agent_end":
      finishStreaming(projection, "completed");
      return;
    case "agent_settled": {
      const aborted = booleanField(data, "aborted");
      if (!aborted) {
        finishStreaming(projection, "completed");
        return;
      }
      const round = projection.activeRound;
      const settled = settleProjection(projection, "stopped", event.time);
      if (settled.length === 0) addNotice(projection, event, "info", "本轮运行已停止", round);
      return;
    }
    case "auto_retry_start": {
      const attempt = numberField(data, "attempt");
      const maxAttempts = numberField(data, "maxAttempts");
      const errorMessage = stringField(data, "errorMessage");
      const suffix = attempt > 0 && maxAttempts > 0 ? `（第 ${attempt}/${maxAttempts} 次）` : "";
      addNotice(projection, event, "info", `模型请求失败，正在重试${suffix}${errorMessage ? `：${errorMessage}` : ""}`);
      return;
    }
    case "compaction_start":
      addNotice(projection, event, "info", "正在压缩上下文");
      return;
    case "compaction_end": {
      const errorMessage = stringField(data, "errorMessage");
      if (errorMessage) addNotice(projection, event, "error", `上下文压缩失败：${errorMessage}`);
      return;
    }
    default:
      return;
  }
}

function applyMessageStart(projection: ConversationProjection, event: SessionEvent, data: JsonObject): void {
  const message = asObject(data.message);
  if (!message || stringField(message, "role") !== "assistant") return;
  finishStreaming(projection, "completed");
  const entry = createAssistantEntry(event, projection.activeRound);
  projection.entries.push(entry);
  projection.activeAssistant = entry;
  projection.lastAssistant = entry;
}

function applyMessageUpdate(projection: ConversationProjection, event: SessionEvent, data: JsonObject): void {
  const update = asObject(data.assistantMessageEvent);
  if (!update) return;
  const entry = projection.activeAssistant ?? createFallbackAssistant(projection, event);
  const contentIndex = numberField(update, "contentIndex");
  switch (stringField(update, "type")) {
    case "text_start": {
      const block = ensureTextBlock(entry, contentIndex);
      block.streaming = true;
      touchBlock(entry, block);
      return;
    }
    case "text_delta": {
      const block = ensureTextBlock(entry, contentIndex);
      block.text += stringField(update, "delta");
      block.streaming = true;
      touchBlock(entry, block);
      return;
    }
    case "text_end": {
      const block = ensureTextBlock(entry, contentIndex);
      block.text = stringField(update, "content");
      block.streaming = false;
      touchBlock(entry, block);
      return;
    }
    case "thinking_start": {
      const block = ensureThinkingBlock(entry, contentIndex);
      block.streaming = true;
      block.startedAt = event.time;
      touchBlock(entry, block);
      return;
    }
    case "thinking_delta": {
      const block = ensureThinkingBlock(entry, contentIndex);
      block.text += stringField(update, "delta");
      block.streaming = true;
      block.startedAt = block.startedAt || event.time;
      block.lastDeltaAt = event.time;
      touchBlock(entry, block);
      return;
    }
    case "thinking_end": {
      const block = ensureThinkingBlock(entry, contentIndex);
      block.text = stringField(update, "content");
      block.streaming = false;
      block.durationMs = optionalNumberField(update, "thinkingDurationMs") ?? durationBetween(block.startedAt, block.lastDeltaAt ?? event.time);
      block.reasoningTokens = optionalNumberField(asObject(data.usage), "reasoning") ?? block.reasoningTokens;
      touchBlock(entry, block);
      return;
    }
    case "toolcall_start": {
      const block = ensureToolBlock(projection, entry, contentIndex);
      block.status = "preparing";
      block.toolCallId = stringField(update, "id") || block.toolCallId;
      block.name = stringField(update, "toolName") || block.name;
      indexToolBlock(projection, entry, block);
      touchBlock(entry, block);
      return;
    }
    case "toolcall_delta": {
      const block = ensureToolBlock(projection, entry, contentIndex);
      block.argumentsText += stringField(update, "delta");
      block.status = "preparing";
      touchBlock(entry, block);
      return;
    }
    case "toolcall_end": {
      const block = ensureToolBlock(projection, entry, contentIndex);
      applyToolCall(projection, entry, block, asObject(update.toolCall));
      touchBlock(entry, block);
      return;
    }
    default:
      return;
  }
}

function applyMessageEnd(projection: ConversationProjection, event: SessionEvent, data: JsonObject): void {
  const message = asObject(data.message);
  if (!message || stringField(message, "role") !== "assistant") return;
  const entry = projection.activeAssistant ?? createFallbackAssistant(projection, event);
  finalizeAssistantContent(projection, entry, message.content);
  applyReasoningUsage(entry, asObject(message.usage));
  entry.stopReason = stringField(message, "stopReason");
  entry.errorMessage = stringField(message, "errorMessage");
  entry.endedAt = event.time;
  const timestamp = finiteField(message, "timestamp");
  if (timestamp !== undefined) entry.piMessageTimestamp = timestamp;
  if (entry.errorMessage || entry.stopReason === "error") entry.status = "error";
  entry.revision += 1;
  projection.activeAssistant = undefined;
  projection.lastAssistant = entry;
}

function applyToolExecutionStart(projection: ConversationProjection, event: SessionEvent, data: JsonObject): void {
  const parentToolCallId = stringField(data, "parentToolCallId");
  const target = parentToolCallId
    ? nestedToolBlockForExecution(projection, event, data, parentToolCallId)
    : toolBlockForExecution(projection, event, data);
  if (!target) return;
  const { entry, block, rootBlock } = target;
  block.status = "running";
  block.name = stringField(data, "toolName") || block.name;
  block.startedAt = block.startedAt || event.time;
  if ("args" in data) block.argumentsText = formatJson(data.args);
  indexToolBlock(projection, entry, block, rootBlock);
  touchToolTarget(entry, block, rootBlock);
}

function applyToolExecutionUpdate(projection: ConversationProjection, event: SessionEvent, data: JsonObject): void {
  const parentToolCallId = stringField(data, "parentToolCallId");
  const target = parentToolCallId
    ? nestedToolBlockForExecution(projection, event, data, parentToolCallId)
    : toolBlockForExecution(projection, event, data);
  if (!target) return;
  const { entry, block, rootBlock } = target;
  block.status = "running";
  const details = toolResultDetails(data.partialResult);
  if (details !== undefined) block.details = details;
  const omitDetailsFallback = block.name === "codemode";
  const output = toolResultText(data.partialResult, omitDetailsFallback);
  if (output || !omitDetailsFallback) block.output = output;
  touchToolTarget(entry, block, rootBlock);
}

function applyToolExecutionEnd(projection: ConversationProjection, event: SessionEvent, data: JsonObject): void {
  const parentToolCallId = stringField(data, "parentToolCallId");
  const target = parentToolCallId
    ? nestedToolBlockForExecution(projection, event, data, parentToolCallId)
    : toolBlockForExecution(projection, event, data);
  if (!target) return;
  const { entry, block, rootBlock } = target;
  block.isError = booleanField(data, "isError");
  block.status = block.isError ? "failed" : "completed";
  const details = toolResultDetails(data.result);
  if (details !== undefined) block.details = details;
  block.output = toolResultText(data.result, block.name === "codemode");
  block.endedAt = event.time;
  const durationMs = numberField(data, "durationMs");
  block.durationMs = durationMs > 0 ? durationMs : undefined;
  if (!parentToolCallId && block.nestedTools) {
    settleNestedTools(block.nestedTools, "stopped", event.time);
  }
  touchToolTarget(entry, block, rootBlock);
}

function createAssistantEntry(event: SessionEvent, round?: ConversationRound): AssistantConversationEntry {
  return {
    kind: "assistant",
    id: `assistant-${event.sequence}`,
    revision: 0,
    time: event.time,
    status: "streaming",
    stopReason: "",
    errorMessage: "",
    blocks: [],
    round,
  };
}

function createFallbackAssistant(projection: ConversationProjection, event: SessionEvent): AssistantConversationEntry {
  const entry = createAssistantEntry(event, projection.activeRound);
  projection.entries.push(entry);
  projection.activeAssistant = entry;
  projection.lastAssistant = entry;
  return entry;
}

function finalizeAssistantContent(projection: ConversationProjection, entry: AssistantConversationEntry, content: unknown): void {
  if (!Array.isArray(content)) return;
  for (const [index, item] of content.entries()) {
    const part = asObject(item);
    if (!part) continue;
    switch (stringField(part, "type")) {
      case "text": {
        const block = ensureTextBlock(entry, index);
        block.text = stringField(part, "text");
        block.streaming = false;
        touchBlock(entry, block);
        break;
      }
      case "thinking": {
        const block = ensureThinkingBlock(entry, index);
        block.text = stringField(part, "thinking");
        block.streaming = false;
        block.redacted = booleanField(part, "redacted");
        touchBlock(entry, block);
        break;
      }
      case "toolCall": {
        const block = ensureToolBlock(projection, entry, index);
        applyToolCall(projection, entry, block, part);
        touchBlock(entry, block);
        break;
      }
      default:
        break;
    }
  }
}

function applyReasoningUsage(entry: AssistantConversationEntry, usage: JsonObject | undefined): void {
  const reasoningTokens = optionalNumberField(usage, "reasoning");
  if (reasoningTokens === undefined) return;
  const thinkingBlocks = entry.blocks.filter(
    (block): block is ThinkingConversationBlock => block.kind === "thinking",
  );
  if (thinkingBlocks.length !== 1) return;
  const block = thinkingBlocks[0];
  if (!block || block.reasoningTokens === reasoningTokens) return;
  block.reasoningTokens = reasoningTokens;
  touchBlock(entry, block);
}

function applyToolCall(
  projection: ConversationProjection,
  entry: AssistantConversationEntry,
  block: ToolConversationBlock,
  toolCall: JsonObject | undefined,
): void {
  if (!toolCall) return;
  block.toolCallId = stringField(toolCall, "id") || block.toolCallId;
  block.name = stringField(toolCall, "name") || block.name;
  const argumentsError = stringField(toolCall, "argumentsError");
  if (argumentsError) {
    block.argumentsText = argumentsError;
  } else if ("arguments" in toolCall) {
    block.argumentsText = formatJson(toolCall.arguments);
  }
  if (block.status === "preparing") block.status = "pending";
  indexToolBlock(projection, entry, block);
}

function nestedToolBlockForExecution(
  projection: ConversationProjection,
  event: SessionEvent,
  data: JsonObject,
  parentToolCallId: string,
): IndexedToolBlock | undefined {
  const toolCallId = stringField(data, "toolCallId");
  if (toolCallId) {
    const existing = projection.toolBlocks.get(toolCallId);
    if (existing) return existing;
  }
  const parent = projection.toolBlocks.get(parentToolCallId);
  if (!parent) return undefined;
  const rootBlock = parent.rootBlock ?? parent.block;
  const nestedTools = rootBlock.nestedTools ?? (rootBlock.nestedTools = []);
  const block: ToolConversationBlock = {
    kind: "tool",
    id: `${rootBlock.id}-nested-${event.sequence}`,
    order: nestedTools.length,
    revision: 0,
    toolCallId,
    parentToolCallId: rootBlock.toolCallId || parentToolCallId,
    name: stringField(data, "toolName"),
    argumentsText: "args" in data ? formatJson(data.args) : "",
    output: "",
    status: "pending",
    isError: false,
  };
  nestedTools.push(block);
  indexToolBlock(projection, parent.entry, block, rootBlock);
  return { entry: parent.entry, block, rootBlock };
}

function toolBlockForExecution(
  projection: ConversationProjection,
  event: SessionEvent,
  data: JsonObject,
): IndexedToolBlock | undefined {
  const toolCallId = stringField(data, "toolCallId");
  if (toolCallId) {
    const existing = projection.toolBlocks.get(toolCallId);
    if (existing) return existing;
  }
  const entry = projection.lastAssistant ?? createFallbackAssistant(projection, event);
  const order = nextBlockOrder(entry);
  const block: ToolConversationBlock = {
    kind: "tool",
    id: `${entry.id}-execution-${event.sequence}`,
    order,
    revision: 0,
    toolCallId,
    name: stringField(data, "toolName"),
    argumentsText: "args" in data ? formatJson(data.args) : "",
    output: "",
    status: "pending",
    isError: false,
  };
  insertBlock(entry, block);
  indexToolBlock(projection, entry, block);
  return { entry, block };
}

function ensureTextBlock(entry: AssistantConversationEntry, contentIndex: number): TextConversationBlock {
  const existing = entry.blocks.find(
    (block): block is TextConversationBlock => block.kind === "text" && block.order === contentIndex,
  );
  if (existing) return existing;
  const block: TextConversationBlock = {
    kind: "text",
    id: `${entry.id}-text-${contentIndex}`,
    order: contentIndex,
    revision: 0,
    text: "",
    streaming: true,
  };
  insertBlock(entry, block);
  return block;
}

function ensureThinkingBlock(entry: AssistantConversationEntry, contentIndex: number): ThinkingConversationBlock {
  const existing = entry.blocks.find(
    (block): block is ThinkingConversationBlock => block.kind === "thinking" && block.order === contentIndex,
  );
  if (existing) return existing;
  const block: ThinkingConversationBlock = {
    kind: "thinking",
    id: `${entry.id}-thinking-${contentIndex}`,
    order: contentIndex,
    revision: 0,
    text: "",
    streaming: true,
    redacted: false,
  };
  insertBlock(entry, block);
  return block;
}

function ensureToolBlock(
  projection: ConversationProjection,
  entry: AssistantConversationEntry,
  contentIndex: number,
): ToolConversationBlock {
  const existing = entry.blocks.find(
    (block): block is ToolConversationBlock => block.kind === "tool" && block.order === contentIndex,
  );
  if (existing) return existing;
  const block: ToolConversationBlock = {
    kind: "tool",
    id: `${entry.id}-tool-${contentIndex}`,
    order: contentIndex,
    revision: 0,
    toolCallId: "",
    name: "tool",
    argumentsText: "",
    output: "",
    status: "preparing",
    isError: false,
  };
  insertBlock(entry, block);
  indexToolBlock(projection, entry, block);
  return block;
}

function insertBlock(entry: AssistantConversationEntry, block: ConversationBlock): void {
  const index = entry.blocks.findIndex((item) => item.order > block.order);
  if (index === -1) {
    entry.blocks.push(block);
  } else {
    entry.blocks.splice(index, 0, block);
  }
  entry.revision += 1;
}

function nextBlockOrder(entry: AssistantConversationEntry): number {
  return entry.blocks.reduce((value, block) => Math.max(value, block.order + 1), 0);
}

function indexToolBlock(
  projection: ConversationProjection,
  entry: AssistantConversationEntry,
  block: ToolConversationBlock,
  rootBlock?: ToolConversationBlock,
): void {
  if (!block.toolCallId) return;
  projection.toolBlocks.set(block.toolCallId, rootBlock ? { entry, block, rootBlock } : { entry, block });
}

function touchToolTarget(
  entry: AssistantConversationEntry,
  block: ToolConversationBlock,
  rootBlock?: ToolConversationBlock,
): void {
  block.revision += 1;
  if (rootBlock && rootBlock !== block) rootBlock.revision += 1;
  entry.revision += 1;
}

function touchBlock(entry: AssistantConversationEntry, block: ConversationBlock): void {
  block.revision += 1;
  entry.revision += 1;
}

function finishStreaming(
  projection: ConversationProjection,
  status: AssistantConversationStatus,
): AssistantConversationEntry[] {
  const finished: AssistantConversationEntry[] = [];
  for (const entry of projection.entries) {
    if (entry.kind !== "assistant") continue;
    if (entry.status !== "streaming") continue;
    entry.status = status;
    for (const block of entry.blocks) {
      if ((block.kind === "text" || block.kind === "thinking") && block.streaming) {
        block.streaming = false;
        block.revision += 1;
      }
    }
    entry.revision += 1;
    finished.push(entry);
  }
  projection.activeAssistant = undefined;
  return finished;
}

function terminalAssistantEntry(
  projection: ConversationProjection,
  round: ConversationRound,
): AssistantConversationEntry | undefined {
  for (let index = projection.entries.length - 1; index >= 0; index -= 1) {
    const entry = projection.entries[index];
    if (entry?.kind === "assistant" && entry.round === round) return entry;
  }
  return undefined;
}

function settleRound(projection: ConversationProjection, status: "completed" | "stopped" | "error"): void {
  const round = projection.activeRound;
  if (!round || round.status !== "active") return;
  round.status = status;
  projection.activeRound = undefined;
}

function settleProjection(
  projection: ConversationProjection,
  status: "stopped" | "error",
  endedAt = "",
): AssistantConversationEntry[] {
  settleRound(projection, status);
  const finished = finishStreaming(projection, status);
  for (const entry of finished) {
    for (const block of entry.blocks) {
      if (block.kind !== "tool") continue;
      if (block.nestedTools && settleNestedTools(block.nestedTools, status, endedAt)) {
        block.revision += 1;
        entry.revision += 1;
      }
      if (block.status !== "preparing" && block.status !== "pending" && block.status !== "running") continue;
      block.status = status === "stopped" ? "stopped" : "failed";
      block.isError = status === "error";
      if (!block.endedAt && endedAt) block.endedAt = endedAt;
      if (!block.output) {
        block.output = status === "stopped" ? "工具执行已停止。" : "工具执行没有返回结果。";
      }
      block.revision += 1;
      entry.revision += 1;
    }
  }
  return finished;
}

function settleNestedTools(
  nestedTools: ToolConversationBlock[],
  status: "stopped" | "error",
  endedAt: string,
): boolean {
  let changed = false;
  for (const block of nestedTools) {
    if (block.status !== "preparing" && block.status !== "pending" && block.status !== "running") continue;
    block.status = status === "stopped" ? "stopped" : "failed";
    block.isError = status === "error";
    if (!block.endedAt && endedAt) block.endedAt = endedAt;
    block.revision += 1;
    changed = true;
  }
  return changed;
}

function addNotice(
  projection: ConversationProjection,
  event: SessionEvent,
  tone: "info" | "error",
  text: string,
  round = projection.activeRound,
): void {
  projection.entries.push({
    kind: "notice",
    id: `notice-${event.sequence}`,
    revision: 0,
    time: event.time,
    tone,
    text,
    round,
  });
}

function toolResultDetails(result: unknown): unknown {
  const object = asObject(result);
  if (!object || object.details == null || isEmptyObject(object.details)) return undefined;
  return object.details;
}

function toolResultText(result: unknown, omitDetailsFallback = false): string {
  if (typeof result === "string") return result;
  const object = asObject(result);
  if (!object) return result == null ? "" : formatJson(result);
  const content = messageContentText(object.content);
  if (content) return content;
  if (object.structuredContent != null) return formatJson(object.structuredContent);
  if (!omitDetailsFallback && object.details != null && !isEmptyObject(object.details)) return formatJson(object.details);
  return "";
}

function messageContentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    const object = asObject(item);
    if (!object) continue;
    if (stringField(object, "type") === "text") {
      const text = stringField(object, "text");
      if (text) parts.push(text);
      continue;
    }
    if (stringField(object, "type") === "image") {
      parts.push(`[图片: ${stringField(object, "mimeType") || "unknown"}]`);
    }
  }
  return parts.join("\n");
}

function formatJson(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  try {
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return String(value);
  }
}

function isEmptyObject(value: unknown): boolean {
  const object = asObject(value);
  return Boolean(object && Object.keys(object).length === 0);
}

function parseSessionMetrics(value: unknown): SessionMetrics | undefined {
  const object = asObject(value);
  const context = asObject(object?.context);
  const tokens = asObject(object?.tokens);
  if (!context || !tokens) return undefined;

  const contextTokens = nullableNumberField(context, "tokens");
  const window = finiteField(context, "window");
  const contextPercent = nullableNumberField(context, "percent");
  const input = finiteField(tokens, "input");
  const output = finiteField(tokens, "output");
  const cacheRead = finiteField(tokens, "cacheRead");
  const cacheWrite = finiteField(tokens, "cacheWrite");
  const total = finiteField(tokens, "total");
  const cacheHitRatePercent = nullableNumberField(object, "cacheHitRatePercent");
  const averageOutputTokensPerSecond = nullableNumberField(object, "averageOutputTokensPerSecond");
  if (
    contextTokens === undefined
    || window === undefined
    || contextPercent === undefined
    || input === undefined
    || output === undefined
    || cacheRead === undefined
    || cacheWrite === undefined
    || total === undefined
    || cacheHitRatePercent === undefined
    || averageOutputTokensPerSecond === undefined
  ) {
    return undefined;
  }

  return {
    context: {
      tokens: contextTokens,
      window,
      percent: contextPercent,
    },
    tokens: {
      input,
      output,
      cacheRead,
      cacheWrite,
      total,
    },
    cacheHitRatePercent,
    averageOutputTokensPerSecond,
  };
}

function finiteField(object: JsonObject | undefined, key: string): number | undefined {
  const value = object?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nullableNumberField(object: JsonObject | undefined, key: string): number | null | undefined {
  const value = object?.[key];
  if (value === null) return null;
  return finiteField(object, key);
}

function asObject(value: unknown): JsonObject | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as JsonObject;
}

function stringField(object: JsonObject | undefined, key: string): string {
  const value = object?.[key];
  return typeof value === "string" ? value : "";
}

function stringArrayField(object: JsonObject | undefined, key: string): string[] {
  const value = object?.[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

function booleanField(object: JsonObject | undefined, key: string): boolean {
  return object?.[key] === true;
}

function numberField(object: JsonObject | undefined, key: string): number {
  const value = object?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function optionalNumberField(object: JsonObject | undefined, key: string): number | undefined {
  const value = object?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function durationBetween(startedAt: string | undefined, endedAt: string): number | undefined {
  if (!startedAt) return undefined;
  const started = Date.parse(startedAt);
  const ended = Date.parse(endedAt);
  if (!Number.isFinite(started) || !Number.isFinite(ended) || ended < started) return undefined;
  return ended - started;
}
