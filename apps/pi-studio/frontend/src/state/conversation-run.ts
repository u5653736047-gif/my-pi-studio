import type {
  AssistantConversationEntry,
  ConversationBlock,
  ConversationEntry,
  ConversationRound,
  NoticeConversationEntry,
  UserConversationEntry,
} from "./conversation";

export type ConversationRun = {
  key: string;
  round?: ConversationRound;
  entries: AssistantConversationEntry[];
  notices: NoticeConversationEntry[];
  orderedEntries: (AssistantConversationEntry | NoticeConversationEntry)[];
};

export type ConversationRunSplit = {
  processBlocks: ConversationBlock[];
  processNotices: NoticeConversationEntry[];
  finalBlocks: ConversationBlock[];
  terminalErrorMessage?: string;
  terminalErrorNotice?: NoticeConversationEntry;
};

export type ConversationRunRow =
  | { kind: "user"; entry: UserConversationEntry }
  | { kind: "notice"; entry: NoticeConversationEntry }
  | { kind: "run"; run: ConversationRun };

export function groupConversationRuns(entries: readonly ConversationEntry[]): ConversationRunRow[] {
  const rows: ConversationRunRow[] = [];
  let currentRun: ConversationRun | undefined;

  for (const entry of entries) {
    if (entry.kind === "user") {
      currentRun = undefined;
      rows.push({ kind: "user", entry });
      continue;
    }

    if (entry.kind === "notice") {
      if (!entry.round) {
        currentRun = undefined;
        rows.push({ kind: "notice", entry });
        continue;
      }
      if (!currentRun || currentRun.round !== entry.round) {
        currentRun = openRun(rows, entry.round, entry.id);
      }
      currentRun.notices.push(entry);
      currentRun.orderedEntries.push(entry);
      continue;
    }

    if (!currentRun || currentRun.round !== entry.round) {
      currentRun = openRun(rows, entry.round, entry.id);
    }
    currentRun.entries.push(entry);
    currentRun.orderedEntries.push(entry);
  }

  return rows;
}

export function splitConversationRun(run: ConversationRun): ConversationRunSplit {
  const finalEntry = run.entries.at(-1);
  const terminalErrorMessage =
    run.round?.status === "error" && finalEntry?.errorMessage ? finalEntry.errorMessage : undefined;
  const terminalErrorNotice = terminalRunErrorNotice(run, terminalErrorMessage);
  const processNotices = terminalErrorNotice
    ? run.notices.filter((notice) => notice !== terminalErrorNotice)
    : run.notices;
  const processBlocks: ConversationBlock[] = [];
  let finalBlocks: ConversationBlock[] = [];

  for (const entry of run.entries) {
    if (entry !== finalEntry) processBlocks.push(...entry.blocks);
  }
  if (finalEntry) {
    let lastProcessIndex = -1;
    for (const [index, block] of finalEntry.blocks.entries()) {
      if (block.kind !== "text") lastProcessIndex = index;
    }
    if (lastProcessIndex === -1) {
      finalBlocks = finalEntry.blocks.slice();
    } else {
      processBlocks.push(...finalEntry.blocks.slice(0, lastProcessIndex + 1));
      finalBlocks = finalEntry.blocks.slice(lastProcessIndex + 1);
    }
  }

  return {
    processBlocks,
    processNotices,
    finalBlocks,
    terminalErrorMessage,
    terminalErrorNotice,
  };
}

function terminalRunErrorNotice(
  run: ConversationRun,
  terminalErrorMessage: string | undefined,
): NoticeConversationEntry | undefined {
  if (run.round?.status !== "error" || terminalErrorMessage) return undefined;
  let terminal: NoticeConversationEntry | undefined;
  for (const notice of run.notices) {
    if (notice.tone === "error") terminal = notice;
  }
  return terminal;
}

export function conversationRunRevision(run: ConversationRun): string {
  const round = run.round ? `${run.round.id}:${run.round.status}` : "no-round";
  const entries = run.entries
    .map((entry) => {
      const blocks = entry.blocks.map((block) => `${block.id}:${block.kind}:${block.order}`).join(",");
      return `${entry.id}:${entry.status}:${entry.errorMessage}:${blocks}`;
    })
    .join("|");
  const notices = run.notices.map((entry) => `${entry.id}:${entry.revision}`).join("|");
  return `${round}#${entries}#${notices}`;
}

function openRun(
  rows: ConversationRunRow[],
  round: ConversationRound | undefined,
  firstEntryId: string,
): ConversationRun {
  const roundKey = round?.id ?? "no-round";
  const run: ConversationRun = {
    key: `run-${roundKey}-${firstEntryId}`,
    round,
    entries: [],
    notices: [],
    orderedEntries: [],
  };
  rows.push({ kind: "run", run });
  return run;
}
