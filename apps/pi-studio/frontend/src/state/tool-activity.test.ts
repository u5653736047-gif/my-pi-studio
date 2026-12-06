import type { NoticeConversationEntry, TextConversationBlock, ThinkingConversationBlock, ToolConversationBlock } from "./conversation";
import { groupToolActivity, toolRunActive, toolRunFailureCount, type ToolActivityItem } from "./tool-activity";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
}

function assertList(actual: readonly string[], expected: readonly string[], message: string): void {
  assertEqual(actual.join(","), expected.join(","), message);
}

function tool(id: string, status: ToolConversationBlock["status"] = "completed"): ToolConversationBlock {
  return {
    kind: "tool",
    id,
    order: 0,
    revision: 0,
    toolCallId: id,
    name: "ls",
    argumentsText: "{}",
    output: "",
    status,
    isError: status === "failed",
  };
}

function thinking(id: string): ThinkingConversationBlock {
  return { kind: "thinking", id, order: 0, revision: 0, text: "思考", streaming: false, redacted: false };
}

function text(id: string): TextConversationBlock {
  return { kind: "text", id, order: 0, revision: 0, text: "文本", streaming: false };
}

function notice(id: string): NoticeConversationEntry {
  return { kind: "notice", id, revision: 0, time: "", tone: "info", text: "通知" };
}

const items: ToolActivityItem[] = [
  { kind: "tool", block: tool("tool-1") },
  { kind: "tool", block: tool("tool-2") },
  { kind: "block", block: thinking("thinking-1") },
  { kind: "tool", block: tool("tool-3", "failed") },
  { kind: "tool", block: tool("tool-4", "running") },
  { kind: "notice", notice: notice("notice-1") },
  { kind: "block", block: text("text-1") },
];

const rows = groupToolActivity(items);
assertList(
  rows.map((row) => row.kind),
  ["toolRun", "block", "toolRun", "notice", "block"],
  "continuous tools group and other activity breaks groups",
);
const first = rows[0];
const second = rows[2];
if (first?.kind !== "toolRun" || second?.kind !== "toolRun") throw new Error("missing tool runs");
assertList(first.blocks.map((block) => block.id), ["tool-1", "tool-2"], "first run keeps consecutive tools");
assertList(second.blocks.map((block) => block.id), ["tool-3", "tool-4"], "second run keeps consecutive tools");
assertEqual(first.key, "tool-run-tool-1", "run key uses the first tool");
assertEqual(toolRunFailureCount(second.blocks), 1, "run counts failed and stopped tools");
assertEqual(toolRunActive(second.blocks), true, "run detects active tools");
assertEqual(toolRunFailureCount([tool("tool-stopped", "stopped")]), 0, "stopped tools are not failures");

console.log("tool activity tests passed");
