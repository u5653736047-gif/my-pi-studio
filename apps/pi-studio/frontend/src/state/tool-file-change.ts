import type { ToolConversationBlock } from "./conversation";

export type DiffOperationType = "context" | "add" | "remove";

export type DiffOperation = {
  type: DiffOperationType;
  text: string;
  number: number;
};

export type ToolFileChange = {
  path: string;
  operations: DiffOperation[];
  added: number;
  removed: number;
};

type JsonObject = Record<string, unknown>;

export function toolFileChange(block: Pick<ToolConversationBlock, "name" | "argumentsText">): ToolFileChange | undefined {
  if (block.name !== "write" && block.name !== "edit") return undefined;
  const args = parseJsonObject(block.argumentsText);
  if (!args) return undefined;
  const path = stringValue(args.path) || stringValue(args.file_path);
  if (!path) return undefined;

  if (block.name === "write") {
    const content = stringValue(args.content);
    if (content === undefined) return undefined;
    const operations = content.split("\n").map((text, index) => ({
      type: "add" as const,
      text,
      number: index + 1,
    }));
    return { path, operations, added: operations.length, removed: 0 };
  }

  const edits = editPairs(args);
  if (edits.length === 0) return undefined;
  const operations: DiffOperation[] = [];
  let added = 0;
  let removed = 0;
  for (const edit of edits) {
    const editOperations = diffLines(edit.oldText, edit.newText);
    added += editOperations.filter((operation) => operation.type === "add").length;
    removed += editOperations.filter((operation) => operation.type === "remove").length;
    operations.push(...editOperations);
  }
  return { path, operations, added, removed };
}

export function diffLines(oldText: string, newText: string): DiffOperation[] {
  const oldLines = oldText ? oldText.split("\n") : [];
  const newLines = newText ? newText.split("\n") : [];
  if (oldLines.length * newLines.length > 250000) return fallbackDiffLines(oldLines, newLines);
  const table = Array.from({ length: oldLines.length + 1 }, () => Array(newLines.length + 1).fill(0) as number[]);
  for (let i = oldLines.length - 1; i >= 0; i -= 1) {
    for (let j = newLines.length - 1; j >= 0; j -= 1) {
      table[i]![j] = oldLines[i] === newLines[j]
        ? (table[i + 1]?.[j + 1] ?? 0) + 1
        : Math.max(table[i + 1]?.[j] ?? 0, table[i]?.[j + 1] ?? 0);
    }
  }

  const operations: DiffOperation[] = [];
  let i = 0;
  let j = 0;
  let oldNumber = 1;
  let newNumber = 1;
  while (i < oldLines.length && j < newLines.length) {
    if (oldLines[i] === newLines[j]) {
      operations.push({ type: "context", text: oldLines[i] ?? "", number: oldNumber });
      i += 1;
      j += 1;
      oldNumber += 1;
      newNumber += 1;
    } else if ((table[i + 1]?.[j] ?? 0) >= (table[i]?.[j + 1] ?? 0)) {
      operations.push({ type: "remove", text: oldLines[i] ?? "", number: oldNumber });
      i += 1;
      oldNumber += 1;
    } else {
      operations.push({ type: "add", text: newLines[j] ?? "", number: newNumber });
      j += 1;
      newNumber += 1;
    }
  }
  while (i < oldLines.length) {
    operations.push({ type: "remove", text: oldLines[i] ?? "", number: oldNumber });
    i += 1;
    oldNumber += 1;
  }
  while (j < newLines.length) {
    operations.push({ type: "add", text: newLines[j] ?? "", number: newNumber });
    j += 1;
    newNumber += 1;
  }
  return operations;
}

function fallbackDiffLines(oldLines: string[], newLines: string[]): DiffOperation[] {
  const operations: DiffOperation[] = [];
  oldLines.forEach((text, index) => operations.push({ type: "remove", text, number: index + 1 }));
  newLines.forEach((text, index) => operations.push({ type: "add", text, number: index + 1 }));
  return operations;
}

function editPairs(args: JsonObject): { oldText: string; newText: string }[] {
  if (Array.isArray(args.edits)) {
    return args.edits.flatMap((item) => {
      const edit = asObject(item);
      if (!edit) return [];
      const oldText = stringValue(edit.oldText) ?? stringValue(edit.old_text);
      const newText = stringValue(edit.newText) ?? stringValue(edit.new_text);
      return oldText !== undefined && newText !== undefined ? [{ oldText, newText }] : [];
    });
  }
  const oldText = stringValue(args.oldText) ?? stringValue(args.old_text) ?? stringValue(args.oldString);
  const newText = stringValue(args.newText) ?? stringValue(args.new_text) ?? stringValue(args.newString);
  return oldText !== undefined && newText !== undefined ? [{ oldText, newText }] : [];
}

function parseJsonObject(text: string): JsonObject | undefined {
  if (!text.trim()) return undefined;
  try {
    return asObject(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function asObject(value: unknown): JsonObject | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as JsonObject;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
