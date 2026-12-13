import type { SessionMetrics } from "../models/session";
import type { ConversationEntry, ToolConversationBlock } from "./conversation";
import { utf8Length } from "./prompt-references";

/** Rough token count for text the app can see. Four bytes per token is the
 * usual rule of thumb for mixed text, so this is an estimate, not a count. */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  return Math.max(1, Math.round(utf8Length(text) / 4));
}

export type ContextUsageCategoryId = "system" | "user" | "agent" | "tool";

export type ContextUsageRow = {
  name: string;
  tokens: number;
  /** Percent of the context window. */
  share: number;
};

export type ContextUsageCategory = ContextUsageRow & {
  id: ContextUsageCategoryId;
  /** Empty when the category has nothing to break down. */
  rows: ContextUsageRow[];
};

export type ContextUsage = {
  /** Tokens in the context now. The session reports this; the split below is
   * estimated from the text the app holds. */
  tokens: number;
  window: number;
  percent: number | null;
  categories: ContextUsageCategory[];
  free: ContextUsageRow;
  messageCount: number;
  toolCallCount: number;
};

/** Tool rows a category shows before the rest is folded into one row. */
const maxToolRows = 4;

function shareOf(tokens: number, window: number): number {
  return window > 0 ? (tokens / window) * 100 : 0;
}

/** Splits the context between what the app can measure from the session text.
 * The three measured categories are scaled to the total the session reports,
 * and whatever is left over is the system prompt and the documents it carries. */
export function buildContextUsage(
  entries: readonly ConversationEntry[],
  metrics?: SessionMetrics,
): ContextUsage {
  let userTokens = 0;
  let userMessages = 0;
  let textTokens = 0;
  let thinkingTokens = 0;
  let toolTokens = 0;
  let messageCount = 0;
  let toolCallCount = 0;
  const tools = new Map<string, { tokens: number; count: number }>();

  const addTool = (block: ToolConversationBlock): void => {
    const tokens = estimateTokens(block.argumentsText) + estimateTokens(block.output);
    toolTokens += tokens;
    toolCallCount += 1;
    const tool = tools.get(block.name) ?? { tokens: 0, count: 0 };
    tool.tokens += tokens;
    tool.count += 1;
    tools.set(block.name, tool);
    for (const nested of block.nestedTools ?? []) addTool(nested);
  };

  for (const entry of entries) {
    if (entry.kind === "user") {
      userTokens += estimateTokens(entry.text);
      userMessages += 1;
      messageCount += 1;
      continue;
    }
    if (entry.kind !== "assistant") continue;
    messageCount += 1;
    for (const block of entry.blocks) {
      if (block.kind === "text") textTokens += estimateTokens(block.text);
      else if (block.kind === "thinking") thinkingTokens += estimateTokens(block.text);
      else addTool(block);
    }
  }

  const agentTokens = textTokens + thinkingTokens;
  const measured = userTokens + agentTokens + toolTokens;
  const reported = metrics?.context.tokens ?? null;
  const window = metrics?.context.window ?? 0;
  const tokens = reported ?? measured;
  // Estimates can run past the reported total; scaling keeps the parts
  // adding up to it.
  const scale = reported !== null && measured > reported && measured > 0 ? reported / measured : 1;
  const scaled = (value: number): number => Math.round(value * scale);
  const systemTokens = Math.max(0, tokens - scaled(measured));

  const toolRows: ContextUsageRow[] = [...tools.entries()]
    .sort((a, b) => b[1].tokens - a[1].tokens)
    .map(([name, tool]) => ({
      name: `${name} · ${tool.count} 次`,
      tokens: scaled(tool.tokens),
      share: shareOf(scaled(tool.tokens), window),
    }));
  const shownTools = toolRows.slice(0, maxToolRows);
  const restTools = toolRows.slice(maxToolRows);
  if (restTools.length > 0) {
    const restTokens = restTools.reduce((total, row) => total + row.tokens, 0);
    shownTools.push({
      name: `其他 · ${restTools.length} 种`,
      tokens: restTokens,
      share: shareOf(restTokens, window),
    });
  }

  const categories: ContextUsageCategory[] = [
    {
      id: "system",
      name: "系统提示词与文档",
      tokens: systemTokens,
      share: shareOf(systemTokens, window),
      rows: [],
    },
    {
      id: "user",
      name: "用户消息",
      tokens: scaled(userTokens),
      share: shareOf(scaled(userTokens), window),
      rows: userMessages > 0
        ? [{ name: `${userMessages} 条消息`, tokens: scaled(userTokens), share: shareOf(scaled(userTokens), window) }]
        : [],
    },
    {
      id: "agent",
      name: "Agent 消息",
      tokens: scaled(agentTokens),
      share: shareOf(scaled(agentTokens), window),
      rows: [
        { name: "回复正文", tokens: scaled(textTokens), share: shareOf(scaled(textTokens), window) },
        { name: "思考内容", tokens: scaled(thinkingTokens), share: shareOf(scaled(thinkingTokens), window) },
      ],
    },
    {
      id: "tool",
      name: "工具结果",
      tokens: scaled(toolTokens),
      share: shareOf(scaled(toolTokens), window),
      rows: shownTools,
    },
  ];

  const freeTokens = Math.max(0, window - tokens);
  return {
    tokens,
    window,
    percent: metrics?.context.percent ?? (window > 0 ? shareOf(tokens, window) : null),
    categories,
    free: { name: "空闲余量", tokens: freeTokens, share: shareOf(freeTokens, window) },
    messageCount,
    toolCallCount,
  };
}
