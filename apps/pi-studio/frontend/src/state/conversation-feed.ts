import type {
  ConversationBlock,
  ConversationEntry,
  TextConversationBlock,
  UserConversationEntry,
} from "./conversation";
import { groupConversationRuns, splitConversationRun, type ConversationRun } from "./conversation-run";

export type ConversationFeedItem =
  | { kind: "user"; key: string; entry: UserConversationEntry }
  | { kind: "reply"; key: string; blocks: TextConversationBlock[]; time: string }
  | { kind: "error"; key: string; text: string }
  | { kind: "notice"; key: string; text: string };

export type ConversationFeed = {
  items: ConversationFeedItem[];
  running: boolean;
};

export type ConversationFeedOptions = {
  /** 会话运行中但还没有 assistant 条目时，也应显示运行状态行。 */
  sessionWorking?: boolean;
};

export const stoppedReplyNotice = "已停止，回复可能不完整";
export const fallbackRunError = "本轮运行失败";

/**
 * 默认视图的派生层：只保留用户消息、每一轮的最终 assistant 文本、
 * 轮次结束时的错误或停止提示。thinking、工具调用、中间文本、
 * 过程通知和自动重试错误都留在原始事件里，不进入消息流。
 */
export function buildConversationFeed(
  entries: readonly ConversationEntry[],
  options: ConversationFeedOptions = {},
): ConversationFeed {
  const items: ConversationFeedItem[] = [];
  let running = options.sessionWorking === true;

  for (const row of groupConversationRuns(entries)) {
    if (row.kind === "user") {
      items.push({ kind: "user", key: `user:${row.entry.id}`, entry: row.entry });
      continue;
    }
    if (row.kind === "notice") {
      // 独立的运行通知不显示；独立错误属于会话本身，保留。
      if (row.entry.tone === "error") {
        items.push({ kind: "error", key: `notice:${row.entry.id}`, text: row.entry.text });
      }
      continue;
    }

    const run = row.run;
    if (isRunActive(run)) {
      running = true;
      continue;
    }

    const split = splitConversationRun(run);
    const finalEntry = run.entries.at(-1);
    // 每轮只保留最后一条最终 assistant 文本块。
    const finalText = lastVisibleTextBlock(split.finalBlocks);
    if (finalText) {
      items.push({
        kind: "reply",
        key: `run:${run.key}:reply`,
        blocks: [finalText],
        time: finalEntry?.endedAt ?? finalEntry?.time ?? "",
      });
    }

    const errorText = terminalErrorText(run, split);
    if (errorText) {
      items.push({ kind: "error", key: `run:${run.key}:error`, text: errorText });
      continue;
    }
    if (isRunStopped(run)) {
      items.push({ kind: "notice", key: `run:${run.key}:stopped`, text: stoppedReplyNotice });
    }
  }

  return { items, running };
}

export function isRunActive(run: ConversationRun): boolean {
  if (run.round) return run.round.status === "active";
  return run.entries.some((entry) => entry.status === "streaming");
}

function isRunStopped(run: ConversationRun): boolean {
  return run.round?.status === "stopped" || run.entries.some((entry) => entry.status === "stopped");
}

function terminalErrorText(
  run: ConversationRun,
  split: ReturnType<typeof splitConversationRun>,
): string {
  if (run.round) {
    if (run.round.status !== "error") return "";
    return split.terminalErrorMessage?.trim()
      || split.terminalErrorNotice?.text.trim()
      || fallbackRunError;
  }
  for (let index = run.entries.length - 1; index >= 0; index -= 1) {
    const message = run.entries[index]?.errorMessage.trim();
    if (message) return message;
  }
  for (let index = run.notices.length - 1; index >= 0; index -= 1) {
    const notice = run.notices[index];
    if (notice?.tone === "error" && notice.text.trim()) return notice.text.trim();
  }
  return "";
}

function isVisibleTextBlock(block: ConversationBlock): block is TextConversationBlock {
  return block.kind === "text" && block.text.trim().length > 0;
}

function lastVisibleTextBlock(blocks: readonly ConversationBlock[]): TextConversationBlock | undefined {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block && isVisibleTextBlock(block)) return block;
  }
  return undefined;
}
