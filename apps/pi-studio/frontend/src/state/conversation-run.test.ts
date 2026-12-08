import type {
  AssistantConversationEntry,
  ConversationBlock,
  ConversationRound,
  NoticeConversationEntry,
  TextConversationBlock,
  ThinkingConversationBlock,
  ToolConversationBlock,
  UserConversationEntry,
} from "./conversation";
import { forkTargetForRun, groupConversationRuns, splitConversationRun } from "./conversation-run";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertList(actual: readonly string[], expected: readonly string[], message: string): void {
  assertEqual(actual.join(","), expected.join(","), message);
}

function textBlock(id: string, order: number, text: string): TextConversationBlock {
  return {
    kind: "text",
    id,
    order,
    revision: 0,
    text,
    streaming: false,
  };
}

function thinkingBlock(id: string, order: number, text: string): ThinkingConversationBlock {
  return {
    kind: "thinking",
    id,
    order,
    revision: 0,
    text,
    streaming: false,
    redacted: false,
  };
}

function toolBlock(id: string, order: number): ToolConversationBlock {
  return {
    kind: "tool",
    id,
    order,
    revision: 0,
    toolCallId: id,
    name: "ls",
    argumentsText: "{}",
    output: "",
    status: "completed",
    isError: false,
  };
}

function assistant(id: string, round: ConversationRound, blocks: ConversationBlock[]): AssistantConversationEntry {
  return {
    kind: "assistant",
    id,
    revision: 0,
    time: "2026-12-04T10:00:00.000Z",
    status: "completed",
    stopReason: "stop",
    errorMessage: "",
    blocks,
    round,
  };
}

function erroredAssistant(
  id: string,
  round: ConversationRound,
  blocks: ConversationBlock[],
  errorMessage: string,
): AssistantConversationEntry {
  const entry = assistant(id, round, blocks);
  entry.status = "error";
  entry.stopReason = "error";
  entry.errorMessage = errorMessage;
  return entry;
}

function notice(
  id: string,
  round: ConversationRound,
  tone: "info" | "error" = "info",
  text = "模型请求失败，正在重试",
): NoticeConversationEntry {
  return {
    kind: "notice",
    id,
    revision: 0,
    time: "2026-12-04T10:00:01.000Z",
    tone,
    text,
    round,
  };
}

function errorNotice(id: string, round: ConversationRound, text: string): NoticeConversationEntry {
  return notice(id, round, "error", text);
}

function user(id: string, text: string, round: ConversationRound): UserConversationEntry {
  return {
    kind: "user",
    id,
    revision: 0,
    time: "2026-12-04T10:00:00.000Z",
    text,
    round,
  };
}

const round: ConversationRound = { id: "round-1", status: "completed" };
const rows = groupConversationRuns([
  assistant("assistant-1", round, [
    textBlock("early-text", 0, "我先检查。"),
    thinkingBlock("thinking", 1, "需要查看目录。"),
    toolBlock("tool", 2),
  ]),
  notice("notice-1", round),
  assistant("assistant-2", round, [
    textBlock("final-text-1", 0, "已经完成。"),
    textBlock("final-text-2", 1, "可以继续。"),
  ]),
]);

assertEqual(rows.length, 1, "round notices do not split contiguous assistant entries");
const row = rows[0];
if (!row || row.kind !== "run") throw new Error("missing conversation run");
assertEqual(row.run.entries.length, 2, "run groups assistant entries for one round");
assertEqual(row.run.notices[0]?.id, "notice-1", "run keeps round notices");
assertList(
  row.run.orderedEntries.map((entry) => entry.id),
  ["assistant-1", "notice-1", "assistant-2"],
  "run keeps assistant and notice order",
);

const split = splitConversationRun(row.run);
assertList(
  split.processBlocks.map((block) => block.id),
  ["early-text", "thinking", "tool"],
  "process keeps earlier text, thinking, and tool blocks",
);
assertList(
  split.finalBlocks.map((block) => block.id),
  ["final-text-1", "final-text-2"],
  "only trailing text blocks are final output",
);
assertEqual(split.processNotices[0]?.id, "notice-1", "round notices are process items");

const messageBoundaryRows = groupConversationRuns([
  assistant("assistant-intermediate", round, [textBlock("intermediate-text", 0, "我先检查。")]),
  assistant("assistant-final", round, [textBlock("boundary-final-text", 0, "最终回复。")]),
]);
const messageBoundaryRow = messageBoundaryRows[0];
if (!messageBoundaryRow || messageBoundaryRow.kind !== "run") throw new Error("missing message boundary run");
const messageBoundarySplit = splitConversationRun(messageBoundaryRow.run);
assertList(
  messageBoundarySplit.processBlocks.map((block) => block.id),
  ["intermediate-text"],
  "text from an earlier assistant message is process output",
);
assertList(
  messageBoundarySplit.finalBlocks.map((block) => block.id),
  ["boundary-final-text"],
  "final output comes from the final assistant message",
);

const textOnlyRows = groupConversationRuns([
  assistant("assistant-text", round, [
    textBlock("text-1", 0, "第一部分。"),
    textBlock("text-2", 1, "第二部分。"),
  ]),
]);
const textOnlyRow = textOnlyRows[0];
if (!textOnlyRow || textOnlyRow.kind !== "run") throw new Error("missing text-only run");
const textOnlySplit = splitConversationRun(textOnlyRow.run);
assertEqual(textOnlySplit.processBlocks.length, 0, "text-only output has no process blocks");
assertList(
  textOnlySplit.finalBlocks.map((block) => block.id),
  ["text-1", "text-2"],
  "text-only blocks are final output",
);

const firstRound: ConversationRound = { id: "round-first", status: "completed" };
const secondRound: ConversationRound = { id: "round-second", status: "completed" };
const contiguousRoundRows = groupConversationRuns([
  assistant("assistant-round-one", firstRound, [textBlock("round-one-text", 0, "第一轮回复。")]),
  assistant("assistant-round-two", secondRound, [textBlock("round-two-text", 0, "第二轮回复。")]),
]);
assertList(
  contiguousRoundRows.map((row) => row.kind),
  ["run", "run"],
  "different rounds do not share a run row",
);
assertList(
  contiguousRoundRows.flatMap((row) => (row.kind === "run" ? [row.run.entries[0]?.id ?? ""] : [])),
  ["assistant-round-one", "assistant-round-two"],
  "different round entries stay in separate runs",
);

const twoRoundRows = groupConversationRuns([
  user("user-1", "第一个任务", firstRound),
  assistant("assistant-first", firstRound, [textBlock("first-text", 0, "第一个回复。")]),
  user("user-2", "第二个任务", secondRound),
  assistant("assistant-second", secondRound, [textBlock("second-text", 0, "第二个回复。")]),
]);
assertList(
  twoRoundRows.map((row) => row.kind),
  ["user", "run", "user", "run"],
  "two rounds produce separate run rows between user rows",
);
assertEqual(
  twoRoundRows.filter((row) => row.kind === "run").length,
  2,
  "two rounds produce two run rows",
);
assertList(
  twoRoundRows.flatMap((row) => (row.kind === "user" ? [row.entry.id] : [])),
  ["user-1", "user-2"],
  "user rows keep input order",
);
assertList(
  twoRoundRows.flatMap((row) => (row.kind === "run" ? [row.run.entries[0]?.id ?? ""] : [])),
  ["assistant-first", "assistant-second"],
  "run rows keep their round entries separate",
);

const recoveredRound: ConversationRound = { id: "round-recovered", status: "completed" };
const recoveredRows = groupConversationRuns([
  erroredAssistant("assistant-retry-failed", recoveredRound, [], "临时模型失败"),
  notice("notice-retry", recoveredRound),
  assistant("assistant-retry-success", recoveredRound, [textBlock("recovered-text", 0, "重试后完成。")]),
]);
const recoveredRow = recoveredRows[0];
if (!recoveredRow || recoveredRow.kind !== "run") throw new Error("missing recovered retry run");
const recoveredSplit = splitConversationRun(recoveredRow.run);
assertEqual(recoveredSplit.terminalErrorMessage, undefined, "a recovered retry has no terminal error message");
assertEqual(recoveredSplit.terminalErrorNotice, undefined, "a recovered retry has no terminal error notice");

const modelErrorRound: ConversationRound = { id: "round-model-error", status: "error" };
const modelErrorRows = groupConversationRuns([
  erroredAssistant("assistant-terminal-error", modelErrorRound, [], "最终模型失败"),
]);
const modelErrorRow = modelErrorRows[0];
if (!modelErrorRow || modelErrorRow.kind !== "run") throw new Error("missing terminal model error run");
const modelErrorSplit = splitConversationRun(modelErrorRow.run);
assertEqual(modelErrorSplit.terminalErrorMessage, "最终模型失败", "the final assistant error is terminal feedback");
assertEqual(modelErrorSplit.terminalErrorNotice, undefined, "a final assistant error replaces a terminal notice");

const terminalRound: ConversationRound = { id: "round-terminal", status: "error" };
const terminalRows = groupConversationRuns([
  errorNotice("notice-compaction", terminalRound, "上下文压缩失败"),
  errorNotice("notice-terminal", terminalRound, "模型请求失败"),
]);
const terminalRow = terminalRows[0];
if (!terminalRow || terminalRow.kind !== "run") throw new Error("missing terminal error run");
assertEqual(
  splitConversationRun(terminalRow.run).terminalErrorNotice?.id,
  "notice-terminal",
  "terminal error feedback uses the final round error notice",
);
assertList(
  splitConversationRun(terminalRow.run).processNotices.map((entry) => entry.id),
  ["notice-compaction"],
  "process keeps non-terminal error notices but not terminal feedback",
);

for (const status of ["active", "completed"] as const) {
  const nonTerminalRound: ConversationRound = { id: `round-${status}`, status };
  const nonTerminalRows = groupConversationRuns([
    errorNotice(`notice-${status}`, nonTerminalRound, "上下文压缩失败"),
  ]);
  const nonTerminalRow = nonTerminalRows[0];
  if (!nonTerminalRow || nonTerminalRow.kind !== "run") throw new Error(`missing ${status} notice run`);
  assertEqual(
    splitConversationRun(nonTerminalRow.run).processNotices[0]?.id,
    `notice-${status}`,
    `${status} round keeps error notices in the process`,
  );
}

const forkRound: ConversationRound = { id: "round-fork", status: "completed" };
const forkAssistant = assistant("assistant-fork", forkRound, [textBlock("fork-text", 0, "可以分叉。")]);
forkAssistant.piEntryId = "pi-entry-fork";
forkAssistant.piMessageTimestamp = 1765000000123;
const forkRows = groupConversationRuns([forkAssistant]);
const forkRow = forkRows[0];
if (!forkRow || forkRow.kind !== "run") throw new Error("missing fork run");
const forkTarget = forkTargetForRun(forkRow.run);
assertEqual(forkTarget?.piEntryId, "pi-entry-fork", "fork target keeps the Pi entry id");
assertEqual(forkTarget?.piMessageTimestamp, 1765000000123, "fork target keeps the Pi message timestamp");

for (const status of ["active", "stopped", "error"] as const) {
  const inactiveRound: ConversationRound = { id: `round-no-fork-${status}`, status };
  const inactiveRows = groupConversationRuns([
    assistant(`assistant-no-fork-${status}`, inactiveRound, [textBlock(`text-no-fork-${status}`, 0, "不能分叉。")]),
  ]);
  const inactiveRow = inactiveRows[0];
  if (!inactiveRow || inactiveRow.kind !== "run") throw new Error(`missing ${status} fork run`);
  inactiveRow.run.entries[0]!.piEntryId = "pi-entry-inactive";
  assertEqual(forkTargetForRun(inactiveRow.run), undefined, `${status} round cannot fork`);
}

const emptyForkRound: ConversationRound = { id: "round-empty-fork", status: "completed" };
const emptyForkRows = groupConversationRuns([
  assistant("assistant-empty-fork", emptyForkRound, [textBlock("empty-fork-text", 0, "   ")]),
]);
const emptyForkRow = emptyForkRows[0];
if (!emptyForkRow || emptyForkRow.kind !== "run") throw new Error("missing empty fork run");
emptyForkRow.run.entries[0]!.piEntryId = "pi-entry-empty";
assertEqual(forkTargetForRun(emptyForkRow.run), undefined, "empty final text cannot fork");

const missingTargetRows = groupConversationRuns([
  assistant("assistant-missing-target", forkRound, [textBlock("missing-target-text", 0, "没有目标。")]),
]);
const missingTargetRow = missingTargetRows[0];
if (!missingTargetRow || missingTargetRow.kind !== "run") throw new Error("missing targetless fork run");
assertEqual(forkTargetForRun(missingTargetRow.run), undefined, "a run without a Pi target cannot fork");

console.log("conversation run tests passed");
