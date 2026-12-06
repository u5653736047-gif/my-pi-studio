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

export type ToolDiffCounts = {
  added: number;
  removed: number;
};

export type ToolFileTarget = {
  rawPath: string;
  fileName: string;
  relativePath: string;
};

export type ToolFileSummary = {
  target: ToolFileTarget;
  diff?: ToolDiffCounts;
  change?: ToolFileChange;
};

type SingleFileToolKind = "read" | "write" | "edit" | "file";

type JsonObject = Record<string, unknown>;

type ParsedAbsolutePath = {
  rootKey: string;
  caseInsensitive: boolean;
  separator: "/" | "\\";
  segments: string[];
};

const SINGLE_FILE_TOOL_KINDS: Readonly<Record<string, SingleFileToolKind>> = {
  read: "read",
  read_file: "read",
  view_file: "read",
  write: "write",
  write_file: "write",
  create_file: "write",
  edit: "edit",
  edit_file: "edit",
  patch_file: "edit",
  delete_file: "file",
};

const FILE_PATH_KEYS = ["path", "file_path", "filePath", "file"] as const;

export function isFileChangeTool(name: string): boolean {
  const kind = singleFileToolKind(name);
  return kind === "write" || kind === "edit";
}

export function toolFileSummary(
  block: Pick<ToolConversationBlock, "name" | "argumentsText">,
  workspacePath?: string,
): ToolFileSummary | undefined {
  const kind = singleFileToolKind(block.name);
  if (!kind) return undefined;
  const args = parseJsonObject(block.argumentsText);
  if (!args) return undefined;
  const rawPath = extractFilePath(args);
  if (!rawPath) return undefined;

  const target: ToolFileTarget = {
    rawPath,
    fileName: fileBaseName(rawPath),
    relativePath: toRelativeDisplayPath(rawPath, workspacePath),
  };
  const change = kind === "write" || kind === "edit" ? fileChangeFromArgs(kind, rawPath, args) : undefined;
  const diff = change && (change.added > 0 || change.removed > 0)
    ? { added: change.added, removed: change.removed }
    : undefined;
  return { target, diff, change };
}

export function toolFileChange(block: Pick<ToolConversationBlock, "name" | "argumentsText">): ToolFileChange | undefined {
  const kind = singleFileToolKind(block.name);
  if (kind !== "write" && kind !== "edit") return undefined;
  const args = parseJsonObject(block.argumentsText);
  if (!args) return undefined;
  const path = extractFilePath(args);
  if (!path) return undefined;
  return fileChangeFromArgs(kind, path, args);
}

export function fileBaseName(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return rawPath.trim();
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? trimmed;
}

export function toRelativeDisplayPath(rawPath: string, workspacePath?: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";

  const parsedTarget = parseAbsolutePath(trimmed);
  if (!parsedTarget) return normalizeRelativePath(trimmed);

  const trimmedWorkspace = workspacePath?.trim() ?? "";
  if (!trimmedWorkspace) return trimmed;
  const parsedWorkspace = parseAbsolutePath(trimmedWorkspace);
  if (!parsedWorkspace || parsedWorkspace.rootKey !== parsedTarget.rootKey) return trimmed;

  const caseInsensitive = parsedWorkspace.caseInsensitive || parsedTarget.caseInsensitive;
  let shared = 0;
  const minLength = Math.min(parsedWorkspace.segments.length, parsedTarget.segments.length);
  while (shared < minLength) {
    const left = parsedWorkspace.segments[shared] ?? "";
    const right = parsedTarget.segments[shared] ?? "";
    const matches = caseInsensitive ? left.toLowerCase() === right.toLowerCase() : left === right;
    if (!matches) break;
    shared += 1;
  }

  const upCount = parsedWorkspace.segments.length - shared;
  const remainder = parsedTarget.segments.slice(shared);
  const parts = [...Array<string>(upCount).fill(".."), ...remainder];
  if (parts.length === 0) return ".";
  return parts.join(parsedWorkspace.separator);
}

function fileChangeFromArgs(kind: "write" | "edit", path: string, args: JsonObject): ToolFileChange | undefined {
  if (kind === "write") {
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

function singleFileToolKind(name: string): SingleFileToolKind | undefined {
  return SINGLE_FILE_TOOL_KINDS[name.trim().toLowerCase()];
}

function extractFilePath(args: JsonObject): string | undefined {
  for (const key of FILE_PATH_KEYS) {
    const value = stringValue(args[key])?.trim();
    if (value) return value;
  }
  return undefined;
}

function parseAbsolutePath(value: string): ParsedAbsolutePath | undefined {
  const driveMatch = /^([A-Za-z]):(?:[\\/](.*))?$/.exec(value);
  if (driveMatch) {
    const drive = driveMatch[1]!.toLowerCase();
    const rest = driveMatch[2] ?? "";
    const separator: "/" | "\\" = value.includes("\\") ? "\\" : "/";
    return {
      rootKey: `${drive}:`,
      caseInsensitive: true,
      separator,
      segments: normalizeSegments(rest, true),
    };
  }

  const uncMatch = /^(?:\\\\|\/\/)([^\\/]+)[\\/]([^\\/]+)(?:[\\/](.*))?$/.exec(value);
  if (uncMatch) {
    const server = uncMatch[1]!.toLowerCase();
    const share = uncMatch[2]!.toLowerCase();
    const rest = uncMatch[3] ?? "";
    const separator: "/" | "\\" = value.includes("\\") ? "\\" : "/";
    return {
      rootKey: `//${server}/${share}`,
      caseInsensitive: true,
      separator,
      segments: normalizeSegments(rest, true),
    };
  }

  if (value.startsWith("/")) {
    return {
      rootKey: "/",
      caseInsensitive: false,
      separator: "/",
      segments: normalizeSegments(value.slice(1), true),
    };
  }

  return undefined;
}

function normalizeRelativePath(value: string): string {
  const separator: "/" | "\\" = value.includes("\\") ? "\\" : "/";
  const segments = normalizeSegments(value, false);
  return segments.length > 0 ? segments.join(separator) : ".";
}

function normalizeSegments(value: string, clampAtRoot: boolean): string[] {
  const resolved: string[] = [];
  for (const part of value.split(/[\\/]+/)) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolved.length > 0 && resolved.at(-1) !== "..") {
        resolved.pop();
      } else if (!clampAtRoot) {
        resolved.push("..");
      }
      continue;
    }
    resolved.push(part);
  }
  return resolved;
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
