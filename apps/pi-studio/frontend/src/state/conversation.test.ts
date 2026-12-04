import type { SessionEvent } from "../models/session";
import { ConversationStore } from "./conversation";
import type { AssistantConversationEntry, ToolConversationBlock } from "./conversation";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertTrue(value: boolean, message: string): void {
  if (!value) throw new Error(message);
}

function event(sequence: number, kind: string, name: string, data?: unknown, time = "2026-12-04T10:00:00.000Z"): SessionEvent {
  return {
    sequence,
    sessionId: "s-test",
    kind,
    name,
    data,
    time,
  };
}

function assistantEntries(store: ConversationStore): AssistantConversationEntry[] {
  return store.entries("s-test").filter((entry): entry is AssistantConversationEntry => entry.kind === "assistant");
}

function toolBlocks(entry: AssistantConversationEntry): ToolConversationBlock[] {
  return entry.blocks.filter((block): block is ToolConversationBlock => block.kind === "tool");
}

function requireAssistant(store: ConversationStore): AssistantConversationEntry {
  const entry = assistantEntries(store)[0];
  if (!entry) throw new Error("missing assistant entry");
  return entry;
}

const completed = new ConversationStore();
completed.ingest(event(1, "user", "prompt", { text: "你好" }));
completed.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
completed.ingest(event(3, "pi", "message_update", {
  assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "你好" },
}));
completed.ingest(event(4, "pi", "message_end", {
  message: { role: "assistant", content: [{ type: "text", text: "你好" }], stopReason: "stop" },
}));
completed.ingest(event(5, "host", "prompt_done", { success: true }));
assertEqual(assistantEntries(completed)[0]?.status, "completed", "prompt completion marks assistant completed");

const aborted = new ConversationStore();
aborted.ingest(event(1, "user", "prompt", { text: "查看目录" }));
aborted.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
aborted.ingest(event(3, "pi", "tool_execution_start", {
  toolCallId: "call-1",
  toolName: "ls",
  args: { path: "." },
}, "2026-12-04T10:01:00.000Z"));
aborted.ingest(event(4, "pi", "agent_settled", { aborted: true }, "2026-12-04T10:01:03.000Z"));
const abortedAssistant = requireAssistant(aborted);
assertEqual(abortedAssistant?.status, "stopped", "abort marks assistant stopped");
assertEqual(toolBlocks(abortedAssistant)[0]?.status, "stopped", "abort marks running tool stopped");
assertEqual(toolBlocks(abortedAssistant)[0]?.isError, false, "stopped tool is not an error");
assertEqual(toolBlocks(abortedAssistant)[0]?.endedAt, "2026-12-04T10:01:03.000Z", "stopped tool keeps stop time");
assertTrue(!aborted.entries("s-test").some((entry) => entry.kind === "notice"), "inline stopped state replaces duplicate notice");

const failed = new ConversationStore();
failed.ingest(event(1, "user", "prompt", { text: "你好" }));
failed.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
failed.ingest(event(3, "error", "session_error", { message: "模型请求失败" }, "2026-12-04T10:02:00.000Z"));
const failedAssistant = requireAssistant(failed);
assertEqual(failedAssistant?.status, "error", "session error marks assistant error");
assertEqual(failedAssistant?.errorMessage, "模型请求失败", "session error stays with assistant");
assertTrue(!failed.entries("s-test").some((entry) => entry.kind === "notice"), "inline error replaces duplicate notice");

const orphanError = new ConversationStore();
orphanError.ingest(event(1, "error", "session_error", { message: "宿主进程退出" }));
assertEqual(orphanError.entries("s-test")[0]?.kind, "notice", "error without assistant remains a notice");

const timed = new ConversationStore();
timed.ingest(event(1, "pi", "tool_execution_start", {
  toolCallId: "call-1",
  toolName: "ls",
  args: { path: "." },
}, "2026-12-04T10:03:00.000Z"));
timed.ingest(event(2, "pi", "tool_execution_end", {
  toolCallId: "call-1",
  toolName: "ls",
  result: "README.md",
  isError: false,
  durationMs: 1200,
}, "2026-12-04T10:03:01.200Z"));
const timedTool = toolBlocks(requireAssistant(timed))[0];
assertEqual(timedTool?.startedAt, "2026-12-04T10:03:00.000Z", "tool keeps start time");
assertEqual(timedTool?.endedAt, "2026-12-04T10:03:01.200Z", "tool keeps end time");
assertEqual(timedTool?.durationMs, 1200, "tool keeps duration");

console.log("conversation state tests passed");
