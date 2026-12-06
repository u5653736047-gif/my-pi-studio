import type {
  ConversationBlock,
  NoticeConversationEntry,
  ToolConversationBlock,
} from "./conversation";

export type ProcessBlock = Exclude<ConversationBlock, ToolConversationBlock>;

export type ToolActivityItem =
  | { kind: "block"; block: ProcessBlock }
  | { kind: "notice"; notice: NoticeConversationEntry }
  | { kind: "tool"; block: ToolConversationBlock };

export type ToolActivityRow =
  | { kind: "block"; block: ProcessBlock }
  | { kind: "notice"; notice: NoticeConversationEntry }
  | { kind: "toolRun"; key: string; blocks: ToolConversationBlock[] };

export function groupToolActivity(items: readonly ToolActivityItem[]): ToolActivityRow[] {
  const rows: ToolActivityRow[] = [];
  let tools: ToolConversationBlock[] = [];

  const flushTools = () => {
    if (tools.length === 0) return;
    rows.push({
      kind: "toolRun",
      key: `tool-run-${tools[0]?.id ?? "empty"}`,
      blocks: tools,
    });
    tools = [];
  };

  for (const item of items) {
    if (item.kind === "tool") {
      tools.push(item.block);
      continue;
    }
    flushTools();
    rows.push(item);
  }
  flushTools();
  return rows;
}

export function toolRunFailureCount(blocks: readonly ToolConversationBlock[]): number {
  return blocks.filter((block) => block.status === "failed" || block.isError).length;
}

export function toolRunActive(blocks: readonly ToolConversationBlock[]): boolean {
  return blocks.some((block) => block.status === "preparing" || block.status === "pending" || block.status === "running");
}
