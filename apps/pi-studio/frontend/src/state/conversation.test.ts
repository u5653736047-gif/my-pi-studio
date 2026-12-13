import type { SessionEvent } from "../models/session";
import { ConversationStore } from "./conversation";
import type { AssistantConversationEntry, ConversationRound, ThinkingConversationBlock, ToolConversationBlock } from "./conversation";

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

function sessionStats(output: number): unknown {
  return {
    context: { tokens: 54200, window: 128000, percent: 42.3 },
    tokens: { input: 1200, output, cacheRead: 52000, cacheWrite: 800, total: 54000 + output },
    cacheHitRatePercent: 96.2,
    averageOutputTokensPerSecond: 81.5,
  };
}

function assistantEntries(store: ConversationStore): AssistantConversationEntry[] {
  return store.entries("s-test").filter((entry): entry is AssistantConversationEntry => entry.kind === "assistant");
}

function toolBlocks(entry: AssistantConversationEntry): ToolConversationBlock[] {
  return entry.blocks.filter((block): block is ToolConversationBlock => block.kind === "tool");
}

function thinkingBlocks(entry: AssistantConversationEntry): ThinkingConversationBlock[] {
  return entry.blocks.filter((block): block is ThinkingConversationBlock => block.kind === "thinking");
}

function requireAssistant(store: ConversationStore): AssistantConversationEntry {
  const entry = assistantEntries(store)[0];
  if (!entry) throw new Error("missing assistant entry");
  return entry;
}

function requireRound(store: ConversationStore): ConversationRound {
  const entry = store.entries("s-test").find((item) => item.kind === "user");
  if (entry?.kind !== "user" || !entry.round) throw new Error("missing conversation round");
  return entry.round;
}

function conversationRounds(store: ConversationStore): ConversationRound[] {
  const rounds: ConversationRound[] = [];
  for (const entry of store.entries("s-test")) {
    if (entry.kind === "user" && entry.round) rounds.push(entry.round);
  }
  return rounds;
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

const timedThinkingStore = new ConversationStore();
timedThinkingStore.ingest(event(1, "pi", "message_start", { message: { role: "assistant" } }, "2026-12-04T10:04:00.000Z"));
timedThinkingStore.ingest(event(2, "pi", "message_update", {
  assistantMessageEvent: { type: "thinking_start", contentIndex: 0 },
}, "2026-12-04T10:04:00.100Z"));
timedThinkingStore.ingest(event(3, "pi", "message_update", {
  assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: "检查目录", thinkingDurationMs: 275 },
  usage: { input: 10, output: 90, cacheRead: 0, cacheWrite: 0, reasoning: 76, totalTokens: 100 },
}, "2026-12-04T10:04:00.500Z"));
const timedThinking = thinkingBlocks(requireAssistant(timedThinkingStore))[0];
assertEqual(timedThinking?.durationMs, 275, "thinking keeps host-measured duration");
assertEqual(timedThinking?.reasoningTokens, 76, "thinking keeps reasoning tokens");

const finalUsageThinkingStore = new ConversationStore();
finalUsageThinkingStore.ingest(event(1, "pi", "message_start", { message: { role: "assistant" } }, "2026-12-04T10:05:00.000Z"));
finalUsageThinkingStore.ingest(event(2, "pi", "message_update", {
  assistantMessageEvent: { type: "thinking_start", contentIndex: 0 },
}, "2026-12-04T10:05:00.100Z"));
finalUsageThinkingStore.ingest(event(3, "pi", "message_update", {
  assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "检查目录" },
}, "2026-12-04T10:05:00.300Z"));
finalUsageThinkingStore.ingest(event(4, "pi", "message_update", {
  assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: "检查目录" },
}, "2026-12-04T10:05:00.900Z"));
finalUsageThinkingStore.ingest(event(5, "pi", "message_end", {
  message: {
    role: "assistant",
    content: [{ type: "thinking", thinking: "检查目录" }],
    stopReason: "stop",
    usage: { input: 10, output: 150, cacheRead: 0, cacheWrite: 0, reasoning: 140, totalTokens: 160 },
  },
}, "2026-12-04T10:05:01.000Z"));
const finalUsageThinking = thinkingBlocks(requireAssistant(finalUsageThinkingStore))[0];
assertEqual(finalUsageThinking?.durationMs, 200, "thinking falls back to the last delta time");
assertEqual(finalUsageThinking?.reasoningTokens, 140, "single thinking block keeps final reasoning tokens");

const roundLifecycle = new ConversationStore();
roundLifecycle.ingest(event(1, "user", "prompt", { text: "修改代码" }));
const lifecycleRound = requireRound(roundLifecycle);
roundLifecycle.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
roundLifecycle.ingest(event(3, "pi", "message_end", {
  message: { role: "assistant", content: [{ type: "text", text: "我先检查。" }], stopReason: "toolUse" },
}));
assertEqual(lifecycleRound.status, "active", "message_end does not complete the round");
roundLifecycle.ingest(event(4, "pi", "message_start", { message: { role: "assistant" } }));
assertEqual(lifecycleRound.status, "active", "a later message_start does not complete the round");
assertTrue(assistantEntries(roundLifecycle).every((entry) => entry.round === lifecycleRound), "assistant entries share the prompt round");
roundLifecycle.ingest(event(5, "pi", "auto_retry_start", { attempt: 1, maxAttempts: 2 }));
const retryNotice = roundLifecycle.entries("s-test").find((entry) => entry.kind === "notice");
assertTrue(retryNotice?.round === lifecycleRound, "round notices share the prompt round");
roundLifecycle.ingest(event(6, "pi", "turn_end", {}));
assertEqual(lifecycleRound.status, "active", "turn_end does not complete the round");
roundLifecycle.ingest(event(7, "pi", "agent_end", {}));
assertEqual(lifecycleRound.status, "active", "agent_end does not complete the round");
roundLifecycle.ingest(event(8, "host", "prompt_done", { success: true }));
assertEqual(lifecycleRound.status, "completed", "prompt_done success completes the round");

const stoppedRound = new ConversationStore();
stoppedRound.ingest(event(1, "user", "prompt", { text: "停止任务" }));
stoppedRound.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
const stopped = requireRound(stoppedRound);
stoppedRound.ingest(event(3, "pi", "agent_settled", { aborted: true }));
assertEqual(stopped.status, "stopped", "aborted agent_settled stops the round");
stoppedRound.ingest(event(4, "host", "prompt_done", { success: true }));
assertEqual(stopped.status, "stopped", "later success does not overwrite a stopped round");

const errorRound = new ConversationStore();
errorRound.ingest(event(1, "user", "prompt", { text: "失败任务" }));
errorRound.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
const failedRound = requireRound(errorRound);
errorRound.ingest(event(3, "error", "session_error", { message: "模型请求失败" }));
assertEqual(failedRound.status, "error", "session error marks the round error");
errorRound.ingest(event(4, "host", "prompt_done", { success: true }));
assertEqual(failedRound.status, "error", "later success does not overwrite an error round");

const failedDoneRound = new ConversationStore();
failedDoneRound.ingest(event(1, "user", "prompt", { text: "宿主失败" }));
failedDoneRound.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
const failedDone = requireRound(failedDoneRound);
failedDoneRound.ingest(event(3, "host", "prompt_done", { success: false, error: "宿主调用失败" }));
assertEqual(failedDone.status, "error", "prompt_done failure marks the round error");

const hostExitRound = new ConversationStore();
hostExitRound.ingest(event(1, "user", "prompt", { text: "宿主退出" }));
hostExitRound.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
const hostExit = requireRound(hostExitRound);
hostExitRound.ingest(event(3, "system", "host_exit", {}));
assertEqual(hostExit.status, "stopped", "host_exit stops the round");

const lateErrorStore = new ConversationStore();
lateErrorStore.ingest(event(1, "user", "prompt", { text: "完成任务" }));
lateErrorStore.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
lateErrorStore.ingest(event(3, "pi", "message_end", {
  message: { role: "assistant", content: [{ type: "text", text: "完成" }], stopReason: "stop" },
}));
lateErrorStore.ingest(event(4, "host", "prompt_done", { success: true }));
const completedLateRound = requireRound(lateErrorStore);
lateErrorStore.ingest(event(5, "error", "session_error", { message: "宿主输出无效" }));
assertEqual(completedLateRound.status, "completed", "late error does not rewrite a completed round");
const lateNotice = lateErrorStore.entries("s-test").find((entry) => entry.kind === "notice");
assertTrue(lateNotice?.round === undefined, "late error notice stays outside the completed round");

const consecutiveErrors = new ConversationStore();
consecutiveErrors.ingest(event(1, "user", "prompt", { text: "第一次任务" }));
consecutiveErrors.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
consecutiveErrors.ingest(event(3, "error", "session_error", { message: "第一次模型失败" }));
consecutiveErrors.ingest(event(4, "user", "prompt", { text: "第二次任务" }));
consecutiveErrors.ingest(event(5, "host", "prompt_done", { success: false, error: "第二次启动失败" }));
const errorRounds = conversationRounds(consecutiveErrors);
assertEqual(errorRounds[0]?.status, "error", "the first round keeps its error state");
assertEqual(errorRounds[1]?.status, "error", "the second round receives its own error state");
assertEqual(
  assistantEntries(consecutiveErrors)[0]?.errorMessage,
  "第一次模型失败",
  "a new-round startup error does not overwrite the previous assistant",
);
const secondErrorNotice = consecutiveErrors.entries("s-test").find((entry) => entry.kind === "notice");
assertTrue(secondErrorNotice?.round === errorRounds[1], "a pre-assistant error notice joins the active round");
assertEqual(
  secondErrorNotice?.kind === "notice" ? secondErrorNotice.text : "",
  "第二次启动失败",
  "the active round shows the new error text",
);

const terminalModelError = new ConversationStore();
terminalModelError.ingest(event(1, "user", "prompt", { text: "模型失败" }));
terminalModelError.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
terminalModelError.ingest(event(3, "pi", "message_end", {
  message: { role: "assistant", content: [], stopReason: "error", errorMessage: "模型不可用" },
}));
const terminalErrorRound = requireRound(terminalModelError);
terminalModelError.ingest(event(4, "host", "prompt_done", { success: true }));
assertEqual(terminalErrorRound.status, "error", "a terminal assistant error makes a successful prompt an error round");

const recoveredRetry = new ConversationStore();
recoveredRetry.ingest(event(1, "user", "prompt", { text: "重试任务" }));
recoveredRetry.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
recoveredRetry.ingest(event(3, "pi", "message_end", {
  message: { role: "assistant", content: [], stopReason: "error", errorMessage: "临时模型失败" },
}));
recoveredRetry.ingest(event(4, "pi", "auto_retry_start", { attempt: 1, maxAttempts: 2, errorMessage: "临时模型失败" }));
recoveredRetry.ingest(event(5, "pi", "message_start", { message: { role: "assistant" } }));
recoveredRetry.ingest(event(6, "pi", "message_end", {
  message: { role: "assistant", content: [{ type: "text", text: "重试后完成" }], stopReason: "stop" },
}));
const recoveredRound = requireRound(recoveredRetry);
recoveredRetry.ingest(event(7, "host", "prompt_done", { success: true }));
assertEqual(recoveredRound.status, "completed", "a successful retry completes the round");

const modelSwitch = new ConversationStore();
modelSwitch.ingest(event(1, "user", "prompt", { text: "你好" }));
modelSwitch.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
modelSwitch.ingest(event(3, "pi", "message_end", {
  message: { role: "assistant", content: [{ type: "text", text: "你好" }], stopReason: "stop" },
}));
modelSwitch.ingest(event(4, "host", "prompt_done", { success: true }));
modelSwitch.ingest(event(5, "system", "model_changed", {
  model: "openai/gpt-5.2",
  providerId: "openai",
  modelId: "gpt-5.2",
  thinkingLevel: "high",
}));
const modelNotice = modelSwitch.entries("s-test").find((entry) => entry.kind === "notice");
assertTrue(modelNotice?.kind === "notice", "model change adds a notice entry");
assertEqual(
  modelNotice?.kind === "notice" ? modelNotice.text : "",
  "模型已切换为 openai/gpt-5.2",
  "model change notice names the new model",
);
assertEqual(
  modelNotice?.kind === "notice" ? modelNotice.tone : "",
  "info",
  "model change notice uses the info tone",
);
assertTrue(modelNotice?.round === undefined, "model change between prompts stays outside the round");

const emptyModelSwitch = new ConversationStore();
emptyModelSwitch.ingest(event(1, "system", "model_changed", { model: "", providerId: "openai", modelId: "" }));
assertTrue(
  !emptyModelSwitch.entries("s-test").some((entry) => entry.kind === "notice"),
  "empty model change adds no notice",
);

const codemodeStore = new ConversationStore();
codemodeStore.ingest(event(1, "pi", "message_start", { message: { role: "assistant" } }));
codemodeStore.ingest(event(2, "pi", "tool_execution_start", {
  toolCallId: "cm-1",
  toolName: "codemode",
  args: { code: 'const x = await tools.ls({ path: "." }); return x;' },
}, "2026-12-04T10:06:00.000Z"));
codemodeStore.ingest(event(3, "pi", "tool_execution_start", {
  toolCallId: "cm-1/1",
  toolName: "ls",
  args: { path: "." },
  parentToolCallId: "cm-1",
}, "2026-12-04T10:06:00.100Z"));
codemodeStore.ingest(event(4, "pi", "tool_execution_update", {
  toolCallId: "cm-1",
  toolName: "codemode",
  partialResult: {
    content: [],
    details: { calls: [{ id: "cm-1/1", name: "ls", args: '{"path":"."}', status: "running" }] },
  },
}, "2026-12-04T10:06:00.150Z"));
codemodeStore.ingest(event(5, "pi", "tool_execution_end", {
  toolCallId: "cm-1/1",
  toolName: "ls",
  result: { content: [{ type: "text", text: "README.md" }] },
  isError: false,
  durationMs: 4,
  parentToolCallId: "cm-1",
}, "2026-12-04T10:06:00.200Z"));
const runningCodemode = toolBlocks(requireAssistant(codemodeStore));
assertEqual(runningCodemode.length, 1, "nested parentToolCallId events do not create top-level tool blocks");
assertEqual(runningCodemode[0]?.output, "", "codemode partial details do not dump JSON into output");
assertTrue(runningCodemode[0]?.details !== undefined, "codemode partial update captures structured details");
assertEqual(runningCodemode[0]?.nestedTools?.length, 1, "nested parentToolCallId events attach to parent nestedTools");
assertEqual(runningCodemode[0]?.nestedTools?.[0]?.toolCallId, "cm-1/1", "nested tool keeps its own toolCallId");
assertEqual(runningCodemode[0]?.nestedTools?.[0]?.parentToolCallId, "cm-1", "nested tool keeps parentToolCallId");
assertEqual(runningCodemode[0]?.nestedTools?.[0]?.name, "ls", "nested tool keeps its tool name");
assertEqual(runningCodemode[0]?.nestedTools?.[0]?.status, "completed", "nested tool tracks completion status");
assertEqual(runningCodemode[0]?.nestedTools?.[0]?.output, "README.md", "nested tool captures full output");
assertEqual(runningCodemode[0]?.nestedTools?.[0]?.durationMs, 4, "nested tool keeps duration");
codemodeStore.ingest(event(6, "pi", "tool_execution_end", {
  toolCallId: "cm-1",
  toolName: "codemode",
  result: {
    content: [
      { type: "text", text: "Script completed\nWall time 0.2 seconds\nOutput:\n" },
      { type: "text", text: "README.md" },
    ],
    details: {
      calls: [{ id: "cm-1/1", name: "ls", args: '{"path":"."}', status: "ok", durationMs: 4 }],
    },
  },
  isError: false,
  durationMs: 200,
}, "2026-12-04T10:06:00.300Z"));
const finishedCodemode = toolBlocks(requireAssistant(codemodeStore))[0];
assertTrue(finishedCodemode?.details !== undefined, "codemode end preserves structured details");
assertTrue(finishedCodemode?.output.includes("README.md") ?? false, "codemode end preserves text output");

const abortedNestedStore = new ConversationStore();
abortedNestedStore.ingest(event(1, "user", "prompt", { text: "执行脚本" }));
abortedNestedStore.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
abortedNestedStore.ingest(event(3, "pi", "tool_execution_start", {
  toolCallId: "cm-abort",
  toolName: "codemode",
  args: { code: 'await tools.bash({ command: "sleep 10" });' },
}, "2026-12-04T10:07:00.000Z"));
abortedNestedStore.ingest(event(4, "pi", "tool_execution_start", {
  toolCallId: "cm-abort/1",
  toolName: "bash",
  args: { command: "sleep 10" },
  parentToolCallId: "cm-abort",
}, "2026-12-04T10:07:00.100Z"));
abortedNestedStore.ingest(event(5, "pi", "agent_settled", { aborted: true }, "2026-12-04T10:07:02.000Z"));
const abortedNested = toolBlocks(requireAssistant(abortedNestedStore))[0]?.nestedTools?.[0];
assertEqual(abortedNested?.status, "stopped", "abort stops active nested tools");

const metricsStore = new ConversationStore();
metricsStore.ingest(event(1, "host", "session_stats", sessionStats(12)));
assertEqual(metricsStore.metrics("s-test")?.tokens.output, 12, "valid session stats are exposed");
assertEqual(metricsStore.metrics("s-test")?.context.window, 128000, "session stats expose the context window");
assertEqual(metricsStore.metrics("s-test")?.cacheHitRatePercent, 96.2, "session stats expose the cache hit rate");

metricsStore.ingest(event(2, "host", "session_stats", sessionStats(18)));
assertEqual(metricsStore.metrics("s-test")?.tokens.output, 18, "newer session stats replace older stats");

metricsStore.ingest(event(3, "host", "session_stats", {
  context: { tokens: null, window: "128000", percent: null },
  tokens: { input: 0 },
}));
assertEqual(metricsStore.metrics("s-test")?.tokens.output, 18, "malformed session stats do not erase valid stats");
metricsStore.ingest(event(4, "host", "session_stats", null));
assertEqual(metricsStore.metrics("s-test")?.tokens.output, 18, "empty session stats do not erase valid stats");

const replayedMetrics = new ConversationStore();
replayedMetrics.replaceEvents("s-test", [
  event(1, "host", "session_stats", sessionStats(20)),
  event(2, "host", "session_stats", sessionStats(26)),
]);
assertEqual(replayedMetrics.metrics("s-test")?.tokens.output, 26, "replaceEvents rebuilds metrics from event history");

const persistedStore = new ConversationStore();
persistedStore.ingest(event(1, "user", "prompt", { text: "记录回复" }));
persistedStore.ingest(event(2, "pi", "message_start", { message: { role: "assistant" } }));
persistedStore.ingest(event(3, "pi", "message_end", {
  message: {
    role: "assistant",
    content: [{ type: "text", text: "完成" }],
    stopReason: "stop",
    timestamp: 1765000000123,
  },
}, "2026-12-04T10:08:00.000Z"));
persistedStore.ingest(event(4, "host", "message_persisted", {
  entryId: "pi-entry-final",
  role: "assistant",
  timestamp: 1765000000123,
}, "2026-12-04T10:08:00.100Z"));
const persistedAssistant = requireAssistant(persistedStore);
assertEqual(persistedAssistant.piEntryId, "pi-entry-final", "message_persisted stores the Pi entry id");
assertEqual(persistedAssistant.piMessageTimestamp, 1765000000123, "message_end stores the Pi message timestamp");
assertEqual(persistedAssistant.endedAt, "2026-12-04T10:08:00.000Z", "message_end stores the assistant end time");

persistedStore.ingest(event(5, "host", "message_persisted", {
  entryId: "ignored-user-entry",
  role: "user",
  timestamp: 1765000000123,
}));
assertEqual(requireAssistant(persistedStore).piEntryId, "pi-entry-final", "user message_persisted events are ignored");

const replayedPersisted = new ConversationStore();
replayedPersisted.replaceEvents("s-test", [
  event(1, "user", "prompt", { text: "记录回复" }),
  event(2, "pi", "message_start", { message: { role: "assistant" } }),
  event(3, "pi", "message_end", {
    message: {
      role: "assistant",
      content: [{ type: "text", text: "完成" }],
      stopReason: "stop",
      timestamp: 1765000000123,
    },
  }, "2026-12-04T10:08:00.000Z"),
  event(4, "host", "message_persisted", {
    entryId: "pi-entry-final",
    role: "assistant",
    timestamp: 1765000000123,
  }, "2026-12-04T10:08:00.100Z"),
]);
assertEqual(requireAssistant(replayedPersisted).piEntryId, "pi-entry-final", "replaceEvents rebuilds the Pi entry id");

const imageStore = new ConversationStore();
imageStore.replaceEvents("s-test", [
  event(1, "user", "prompt", {
    text: "看一下这张图",
    images: ["C:" + String.fromCharCode(92) + "data" + String.fromCharCode(92) + "a.png", ""],
  }),
]);
const imageEntry = imageStore.entries("s-test")[0];
assertEqual(imageEntry?.kind, "user", "keeps the user entry");
assertEqual(
  imageEntry?.kind === "user" ? imageEntry.images?.length : -1,
  1,
  "keeps the pasted image paths and drops empty ones",
);
assertEqual(
  imageEntry?.kind === "user" ? imageEntry.images?.[0] : "",
  "C:" + String.fromCharCode(92) + "data" + String.fromCharCode(92) + "a.png",
  "keeps the image path as it was stored",
);

const textOnlyStore = new ConversationStore();
textOnlyStore.replaceEvents("s-test", [event(1, "user", "prompt", { text: "只有文字" })]);
const textOnlyEntry = textOnlyStore.entries("s-test")[0];
assertEqual(
  textOnlyEntry?.kind === "user" ? textOnlyEntry.images : ["wrong"],
  undefined,
  "leaves images undefined for a message without pictures",
);

console.log("conversation state tests passed");
