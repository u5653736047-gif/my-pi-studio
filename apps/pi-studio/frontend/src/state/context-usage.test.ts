import type { ConversationEntry } from "./conversation";
import { buildContextUsage, estimateTokens } from "./context-usage";
import type { SessionMetrics } from "../models/session";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertTrue(value: boolean, message: string): void {
  if (!value) throw new Error(message);
}

function tool(name: string, args: string, output: string) {
  return {
    kind: "tool" as const,
    id: `${name}-${args}`,
    order: 0,
    revision: 0,
    toolCallId: `${name}-${args}`,
    name,
    argumentsText: args,
    output,
    status: "completed" as const,
    isError: false,
  };
}

const entries: ConversationEntry[] = [
  { kind: "user", id: "u1", revision: 0, time: "", text: "a".repeat(400) },
  {
    kind: "assistant",
    id: "a1",
    revision: 0,
    time: "",
    status: "completed",
    stopReason: "",
    errorMessage: "",
    blocks: [
      { kind: "thinking", id: "t1", order: 0, revision: 0, text: "b".repeat(200), streaming: false, redacted: false },
      { kind: "text", id: "x1", order: 1, revision: 0, text: "c".repeat(800), streaming: false },
      tool("bash", "d".repeat(40), "e".repeat(400)),
      tool("read", "f".repeat(40), "g".repeat(200)),
    ],
  },
];

assertEqual(estimateTokens(""), 0, "counts nothing for empty text");
assertEqual(estimateTokens("abcd"), 1, "counts four bytes as one token");
assertEqual(estimateTokens("a"), 1, "counts any text as at least one token");

const measured = buildContextUsage(entries);
assertEqual(measured.messageCount, 2, "counts user and assistant messages");
assertEqual(measured.toolCallCount, 2, "counts tool calls");
assertEqual(measured.categories[0]!.id, "system", "starts with the system category");
assertEqual(measured.categories[0]!.tokens, 0, "has no system tokens without a reported total");
assertEqual(measured.categories[1]!.tokens, 100, "estimates user messages");
assertEqual(measured.categories[2]!.tokens, 250, "estimates agent text and thinking");
assertEqual(measured.categories[2]!.rows[1]!.tokens, 50, "splits thinking from text");
assertEqual(measured.categories[3]!.tokens, 170, "estimates tool arguments and output");
assertEqual(measured.categories[3]!.rows[0]!.name, "bash · 1 次", "groups tool calls by name");

const metrics: SessionMetrics = {
  context: { tokens: 1000, window: 4000, percent: 25 },
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  cacheHitRatePercent: null,
  averageOutputTokensPerSecond: null,
};
const reported = buildContextUsage(entries, metrics);
assertEqual(reported.tokens, 1000, "keeps the total the session reports");
assertEqual(reported.percent, 25, "keeps the percent the session reports");
assertEqual(reported.categories[0]!.tokens, 480, "puts the rest into system prompt and documents");
assertEqual(reported.free.tokens, 3000, "counts the free rest of the window");
assertEqual(reported.categories[1]!.share, 2.5, "shares are percent of the window");

const small: SessionMetrics = { ...metrics, context: { tokens: 260, window: 4000, percent: 6.5 } };
const scaled = buildContextUsage(entries, small);
const sum = scaled.categories.reduce((total, category) => total + category.tokens, 0);
assertEqual(sum, 260, "scales the estimates down to the reported total");
assertEqual(scaled.categories[0]!.tokens, 0, "leaves no system tokens when the estimates fill the total");
assertTrue(scaled.categories[3]!.tokens < measured.categories[3]!.tokens, "scales tool tokens down");

const empty = buildContextUsage([]);
assertEqual(empty.tokens, 0, "has nothing without entries");
assertEqual(empty.percent, null, "has no percent without a window");

console.log("context usage state tests passed");
