import type { PromptAttachment, PromptAttachmentKind } from "../models/prompt-attachment";
import type { PromptReference } from "../models/prompt-reference";
import { referencePromptLines } from "./prompt-references";

export function createPromptAttachment(kind: PromptAttachmentKind, path: string): PromptAttachment | null {
  const trimmedPath = path.trim();
  if (!isWindowsAbsolutePath(trimmedPath)) return null;
  return {
    id: `${kind}:${normalizePromptAttachmentPath(trimmedPath)}`,
    kind,
    name: promptAttachmentName(trimmedPath),
    path: trimmedPath,
  };
}

export function mergePromptAttachments(
  current: PromptAttachment[],
  incoming: PromptAttachment[],
): PromptAttachment[] {
  const merged: PromptAttachment[] = [];
  const seen = new Set<string>();
  for (const attachment of [...current, ...incoming]) {
    if (seen.has(attachment.id)) continue;
    seen.add(attachment.id);
    merged.push(attachment);
  }
  return merged;
}

export function composePromptMessage(
  message: string,
  attachments: PromptAttachment[],
  references: readonly PromptReference[] = [],
): string {
  if (attachments.length === 0 && references.length === 0) return message;

  const lines: string[] = [];
  if (attachments.length > 0) {
    const files = attachments.filter((attachment) => attachment.kind === "file");
    const folders = attachments.filter((attachment) => attachment.kind === "folder");
    lines.push("用户添加了以下路径。需要查看内容时先读取这些路径。");
    if (files.length > 0) {
      lines.push("", "文件：");
      for (const file of files) lines.push(`- ${file.path}`);
    }
    if (folders.length > 0) {
      lines.push("", "文件夹：");
      for (const folder of folders) lines.push(`- ${folder.path}`);
    }
  }

  const referenceLines = referencePromptLines(references);
  if (referenceLines.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push(...referenceLines);
  }

  if (message.length > 0) lines.push("", "用户消息：", message);
  return lines.join("\n");
}

function normalizePromptAttachmentPath(path: string): string {
  const windowsPath = path.replaceAll("/", "\\");
  return windowsPath.replace(/\\+$/, "").toLowerCase();
}

function promptAttachmentName(path: string): string {
  const windowsPath = path.replaceAll("/", "\\");
  const withoutTrailingSeparators = windowsPath.replace(/\\+$/, "");
  const parts = withoutTrailingSeparators.split("\\").filter((part) => part.length > 0);
  return parts.at(-1) ?? windowsPath;
}

function isWindowsAbsolutePath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\") || path.startsWith("//");
}
