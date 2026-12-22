import type { ConversationEntry } from "./conversation";
import { buildConversationFeed, fallbackRunError, stoppedReplyNotice } from "./conversation-feed";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

const time = "2026-12-22T10:00:00.000Z";
const roundCompleted = { id: "r1", status: "completed" as const };
const completedEntries: ConversationEntry[] = [
  { kind: "user", id: "u1", revision: 1, time, text: "帮我检查样式", round: roundCompleted },
  {
    kind: "assistant", id: "a1", revision: 1, time, status: "completed", stopReason: "stop", errorMessage: "",
    round: roundCompleted, endedAt: time,
    blocks: [
      { kind: "thinking", id: "t1", order: 0, revision: 1, text: "内部思考内容", streaming: false, redacted: false },
      { kind: "tool", id: "tool1", order: 1, revision: 1, toolCallId: "c1", name: "read", argumentsText: "{}", output: "工具输出", status: "completed", isError: false },
      { kind: "text", id: "mid", order: 2, revision: 1, text: "中间说明文字", streaming: false },
      { kind: "text", id: "final", order: 3, revision: 1, text: "最终回复内容", streaming: false },
    ],
  },
];
const feed = buildConversationFeed(completedEntries);
assertEqual(feed.items.length, 2, "completed round keeps user and final reply only");
assertEqual(feed.items[0]?.kind, "user", "first item is user message");
assertEqual(feed.items[1]?.kind, "reply", "second item is final reply");
if (feed.items[1]?.kind === "reply") {
  assertEqual(feed.items[1].blocks.map((block) => block.id).join(","), "final", "only trailing final text block survives");
  assertEqual(feed.items[1].blocks[0]?.text, "最终回复内容", "reply text intact");
  assertEqual(feed.items[1].time, time, "reply keeps final entry time");
}
assertEqual(feed.running, false, "completed conversation is not running");
const rawText = JSON.stringify(feed);
assertEqual(rawText.includes("内部思考内容"), false, "thinking hidden");
assertEqual(rawText.includes("工具输出"), false, "tool output hidden");
assertEqual(rawText.includes("中间说明文字"), false, "intermediate text hidden");

const activeRound = { id: "r2", status: "active" as const };
const activeEntries: ConversationEntry[] = [
  { kind: "user", id: "u2", revision: 1, time, text: "继续", round: activeRound },
  {
    kind: "assistant", id: "a2", revision: 1, time, status: "streaming", stopReason: "", errorMessage: "",
    round: activeRound,
    blocks: [{ kind: "text", id: "streaming", order: 0, revision: 1, text: "流式中间文本", streaming: true }],
  },
];
const activeFeed = buildConversationFeed(activeEntries);
assertEqual(activeFeed.running, true, "active round is running");
assertEqual(activeFeed.items.length, 1, "active round hides streaming reply");
assertEqual(JSON.stringify(activeFeed).includes("流式中间文本"), false, "streaming text hidden");
assertEqual(buildConversationFeed([], { sessionWorking: true }).running, true, "sessionWorking shows running before entries");

const stoppedRound = { id: "r3", status: "stopped" as const };
const stoppedFeed = buildConversationFeed([
  { kind: "user", id: "u3", revision: 1, time, text: "停一下", round: stoppedRound },
  {
    kind: "assistant", id: "a3", revision: 1, time, status: "stopped", stopReason: "aborted", errorMessage: "",
    round: stoppedRound,
    blocks: [
      { kind: "tool", id: "tool3", order: 0, revision: 1, toolCallId: "c3", name: "bash", argumentsText: "{}", output: "x", status: "stopped", isError: false },
      { kind: "text", id: "partial", order: 1, revision: 1, text: "部分回复", streaming: false },
    ],
  },
]);
assertEqual(stoppedFeed.items.map((item) => item.kind).join(","), "user,reply,notice", "stopped round keeps final text and centered notice");
if (stoppedFeed.items[2]?.kind === "notice") assertEqual(stoppedFeed.items[2].text, stoppedReplyNotice, "stopped notice text");

const errorRound = { id: "r4", status: "error" as const };
const errorFeed = buildConversationFeed([
  { kind: "user", id: "u4", revision: 1, time, text: "出错", round: errorRound },
  {
    kind: "assistant", id: "a4", revision: 1, time, status: "error", stopReason: "error", errorMessage: "服务不可用",
    round: errorRound,
    blocks: [
      { kind: "text", id: "pre", order: 0, revision: 1, text: "出错前的文本", streaming: false },
    ],
  },
]);
assertEqual(errorFeed.items.map((item) => item.kind).join(","), "user,reply,error", "error round keeps terminal error");
if (errorFeed.items[2]?.kind === "error") assertEqual(errorFeed.items[2].text, "服务不可用", "terminal error message");

const errorRoundEmpty = { id: "r5", status: "error" as const };
const errorNoMessage = buildConversationFeed([
  { kind: "user", id: "u5", revision: 1, time, text: "失败", round: errorRoundEmpty },
  { kind: "notice", id: "n5", revision: 0, time, tone: "error", text: "", round: errorRoundEmpty },
]);
const lastErrorItem = errorNoMessage.items.at(-1);
assertEqual(lastErrorItem?.kind, "error", "round error without message still shows error");
if (lastErrorItem?.kind === "error") assertEqual(lastErrorItem.text, fallbackRunError, "fallback error text");

const noticesFeed = buildConversationFeed([
  { kind: "notice", id: "n-info", revision: 1, time, tone: "info", text: "模型已切换" },
  { kind: "notice", id: "n-error", revision: 1, time, tone: "error", text: "连接中断" },
]);
assertEqual(noticesFeed.items.length, 1, "standalone info notice hidden, error notice kept");
assertEqual(noticesFeed.items[0]?.kind, "error", "standalone error is rendered as error");
assertEqual(noticesFeed.items[0]?.kind === "error" && noticesFeed.items[0].text, "连接中断", "standalone error text");

const retryRound = { id: "r6", status: "completed" as const };
const retryFeed = buildConversationFeed([
  { kind: "user", id: "u6", revision: 1, time, text: "重试", round: retryRound },
  { kind: "notice", id: "retry", revision: 1, time, tone: "error", text: "自动重试中", round: retryRound },
  {
    kind: "assistant", id: "a6", revision: 1, time, status: "completed", stopReason: "stop", errorMessage: "",
    round: retryRound,
    blocks: [{ kind: "text", id: "ok", order: 0, revision: 1, text: "重试成功回复", streaming: false }],
  },
]);
assertEqual(retryFeed.items.map((item) => item.kind).join(","), "user,reply", "auto retry error hidden after success");

console.log("conversation feed tests passed");
