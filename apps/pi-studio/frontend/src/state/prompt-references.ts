import type { PromptReference } from "../models/prompt-reference";

/** Lines one reference may carry before it is clipped. */
export const maxReferenceLines = 200;
/** UTF-8 bytes one reference may carry before it is clipped. */
export const maxReferenceBytes = 20 * 1024;
/** UTF-8 bytes all references of one message may carry together. */
export const maxTotalReferenceBytes = 60 * 1024;

export type SelectionInput = {
  /** Absolute path of the file. */
  path: string;
  relativePath: string;
  /** The whole document text the selection was made in. */
  text: string;
  from: number;
  to: number;
  language: string;
  unsaved?: boolean;
  /** What the user wrote about this selection. */
  note?: string;
};

export type ClippedText = {
  text: string;
  truncated: boolean;
  originalLines: number;
};

const encoder = new TextEncoder();

export function utf8Length(text: string): number {
  return encoder.encode(text).length;
}

function countLineBreaks(text: string): number {
  let count = 0;
  for (let index = text.indexOf("\n"); index >= 0; index = text.indexOf("\n", index + 1)) count += 1;
  return count;
}

/** Clips a selection to the per-reference limits. The clip never splits a
 * code point in half. */
export function clampReferenceText(text: string): ClippedText {
  const lines = text.split("\n");
  const originalLines = lines.length;
  let clipped = lines.length > maxReferenceLines ? lines.slice(0, maxReferenceLines).join("\n") : text;
  let truncated = clipped !== text;
  if (utf8Length(clipped) > maxReferenceBytes) {
    let low = 0;
    let high = clipped.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (utf8Length(clipped.slice(0, middle)) <= maxReferenceBytes) low = middle;
      else high = middle - 1;
    }
    let end = low;
    // A trailing high surrogate would be half of a code point.
    if (end > 0 && /[\uD800-\uDBFF]/.test(clipped[end - 1] ?? "")) end -= 1;
    clipped = clipped.slice(0, end);
    truncated = true;
  }
  return { text: clipped, truncated, originalLines };
}

function normalizeReferencePath(path: string): string {
  return path.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase();
}

/** Two notes on the same range are two references, so the note takes part in
 * the id. */
function noteFingerprint(note: string): string {
  let hash = 2166136261;
  for (let index = 0; index < note.length; index += 1) {
    hash ^= note.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** Turns a selection in a document into a reference. Returns null for an
 * empty selection. */
export function selectionToReference(input: SelectionInput): PromptReference | null {
  const from = Math.min(input.from, input.to);
  const to = Math.max(input.from, input.to);
  if (to <= from) return null;
  const selected = input.text.slice(from, to);
  if (selected.length === 0) return null;
  const startLine = countLineBreaks(input.text.slice(0, from)) + 1;
  const breaks = countLineBreaks(selected);
  const endLine = startLine + (selected.endsWith("\n") ? Math.max(breaks - 1, 0) : breaks);
  const clipped = clampReferenceText(selected);
  const note = input.note?.trim() ?? "";
  const baseId = `${normalizeReferencePath(input.path)}:${startLine}-${endLine}`;
  return {
    id: note ? `${baseId}#${noteFingerprint(note)}` : baseId,
    path: input.path,
    relativePath: input.relativePath,
    startLine,
    endLine,
    text: clipped.text,
    truncated: clipped.truncated,
    originalLines: clipped.originalLines,
    language: input.language || "text",
    ...(input.unsaved ? { unsaved: true } : {}),
    ...(note ? { note } : {}),
  };
}

export function mergePromptReferences(
  current: readonly PromptReference[],
  incoming: readonly PromptReference[],
): PromptReference[] {
  const merged: PromptReference[] = [];
  const seen = new Set<string>();
  for (const reference of [...current, ...incoming]) {
    if (seen.has(reference.id)) continue;
    seen.add(reference.id);
    merged.push(reference);
  }
  return merged;
}

export function referenceTotalBytes(references: readonly PromptReference[]): number {
  return references.reduce((total, reference) => total + utf8Length(reference.text), 0);
}

/** True when adding the incoming references keeps the message within the
 * total limit. */
export function canAddReferences(
  current: readonly PromptReference[],
  incoming: readonly PromptReference[],
): boolean {
  const merged = mergePromptReferences(current, incoming);
  return referenceTotalBytes(merged) <= maxTotalReferenceBytes;
}

function referenceBaseName(path: string): string {
  const parts = path.replaceAll("\\", "/").split("/").filter((part) => part.length > 0);
  return parts.at(-1) ?? path;
}

/** The file name of a reference, without the line range. */
export function referenceFileName(reference: PromptReference): string {
  return referenceBaseName(reference.relativePath || reference.path);
}

/** Short label for a chip, such as "a.ts:12-20". */
export function referenceLabel(reference: PromptReference): string {
  const range = reference.startLine === reference.endLine
    ? `${reference.startLine}`
    : `${reference.startLine}-${reference.endLine}`;
  return `${referenceBaseName(reference.relativePath || reference.path)}:${range}`;
}

/** The prompt lines of the reference section, without a trailing blank. */
export function referencePromptLines(references: readonly PromptReference[]): string[] {
  if (references.length === 0) return [];
  const lines = ["引用："];
  for (const reference of references) {
    lines.push(`- ${reference.path}:${reference.startLine}-${reference.endLine}`);
    lines.push(`\`\`\`${reference.language}`);
    lines.push(reference.text);
    lines.push("\`\`\`");
    if (reference.unsaved) lines.push("（未保存的修改）");
    if (reference.truncated) lines.push(`（已截断，原选区 ${reference.originalLines} 行）`);
    if (reference.note && reference.note.trim().length > 0) lines.push(`备注：${reference.note.trim()}`);
  }
  return lines;
}
