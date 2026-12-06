import type { ToolConversationBlock } from "./conversation";
import { toRelativeDisplayPath } from "./tool-file-change";

export type CodemodeNestedCallStatus = "running" | "ok" | "error" | "cancelled";

export type CodemodeNestedCall = {
  id: string;
  name: string;
  argsSummary: string;
  rawArgs: string;
  status: CodemodeNestedCallStatus;
  durationMs?: number;
  error?: string;
  cost?: number;
  toolBlock?: ToolConversationBlock;
};

export type CodemodeScriptPreview = {
  fullLines: string[];
  previewLines: string[];
  totalLines: number;
  hiddenLines: number;
  truncated: boolean;
  optionsSummary?: string;
};

export type CodemodeOutputPreview = {
  fullText: string;
  previewText: string;
  totalLines: number;
  hiddenLines: number;
  truncated: boolean;
};

export type CodemodePresentation = {
  script?: CodemodeScriptPreview;
  inferredTools: string[];
  calls: CodemodeNestedCall[];
  output?: CodemodeOutputPreview;
  fullOutputPath?: string;
  totalCost?: number;
  headerSummary: string;
};

type JsonObject = Record<string, unknown>;

export const CODEMODE_SCRIPT_PREVIEW_LINES = 6;
export const CODEMODE_CALLS_PREVIEW_COUNT = 6;
export const CODEMODE_OUTPUT_PREVIEW_LINES = 8;

const SCRIPT_PREVIEW_LINE_MAX_CHARS = 140;
const SCRIPT_PREVIEW_MAX_CHARS = 420;
const OUTPUT_PREVIEW_MAX_CHARS = 600;
const CALL_ARGS_MAX_CHARS = 72;
const OPTIONS_LINE_PATTERN = /^\/\/\s*@options:\s*(.+)$/;
const SCRIPT_HEADER_PATTERN = /^Script (?:completed|failed)\r?\nWall time [\d.]+ seconds\r?\nOutput:\r?\n?/;
const VALID_CALL_STATUSES = new Set<CodemodeNestedCallStatus>(["running", "ok", "error", "cancelled"]);
const PATH_ARG_KEYS = ["path", "file_path", "filePath", "file"] as const;

export function isCodemodeTool(name: string): boolean {
  return name.trim().toLowerCase() === "codemode";
}

export function codemodePresentation(
  block: Pick<ToolConversationBlock, "name" | "argumentsText" | "output" | "details" | "nestedTools">,
  workspacePath?: string,
): CodemodePresentation | undefined {
  if (!isCodemodeTool(block.name)) return undefined;

  const args = parseJsonObject(block.argumentsText);
  const rawCode = args ? stringValue(args.code) : undefined;
  const script = rawCode !== undefined ? buildScriptPreview(rawCode) : undefined;
  const inferredTools = rawCode ? extractInferredTools(rawCode) : [];

  const detailsObj = asObject(block.details);
  const detailCalls = parseNestedCalls(detailsObj?.calls, workspacePath);
  const calls = mergeNestedCalls(detailCalls, block.nestedTools, workspacePath);
  const fullOutputPath = stringValue(detailsObj?.fullOutputPath)?.trim() || undefined;
  const totalCost = sumCallCost(calls);
  const output = buildOutputPreview(block.output);
  const headerSummary = buildHeaderSummary(calls, script, inferredTools);

  return {
    script,
    inferredTools,
    calls,
    output,
    fullOutputPath,
    totalCost,
    headerSummary,
  };
}

export function formatCodemodeCost(cost: number): string {
  return `$${cost >= 0.01 ? cost.toFixed(2) : cost.toPrecision(2)}`;
}

function buildScriptPreview(rawCode: string): CodemodeScriptPreview | undefined {
  const normalized = rawCode.replace(/\r\n?/g, "\n").trimEnd();
  if (!normalized.trim()) return undefined;

  let lines = normalized.split("\n");
  let optionsSummary: string | undefined;
  const firstLine = lines[0]?.trim() ?? "";
  const optionsMatch = OPTIONS_LINE_PATTERN.exec(firstLine);
  if (optionsMatch) {
    optionsSummary = formatOptionsSummary(optionsMatch[1]!.trim());
    lines = lines.slice(1);
    if (lines[0]?.trim() === "") lines = lines.slice(1);
  }
  if (lines.length === 0) lines = [firstLine];

  const previewLines: string[] = [];
  let charBudget = 0;
  let lineTruncated = false;

  for (const line of lines) {
    if (previewLines.length >= CODEMODE_SCRIPT_PREVIEW_LINES) break;
    const clipped = truncateInline(line, SCRIPT_PREVIEW_LINE_MAX_CHARS);
    if (clipped !== line) lineTruncated = true;
    const nextBudget = charBudget + clipped.length + (previewLines.length > 0 ? 1 : 0);
    if (previewLines.length > 0 && nextBudget > SCRIPT_PREVIEW_MAX_CHARS) break;
    previewLines.push(clipped);
    charBudget = nextBudget;
  }

  const hiddenLines = Math.max(0, lines.length - previewLines.length);
  return {
    fullLines: lines,
    previewLines,
    totalLines: lines.length,
    hiddenLines,
    truncated: lineTruncated || hiddenLines > 0,
    optionsSummary,
  };
}

function buildOutputPreview(rawOutput: string): CodemodeOutputPreview | undefined {
  const cleaned = rawOutput.replace(SCRIPT_HEADER_PATTERN, "").replace(/\r\n?/g, "\n").trim();
  if (!cleaned) return undefined;

  const lines = cleaned.split("\n");
  const previewLines: string[] = [];
  let charBudget = 0;
  let clippedAny = false;

  for (const line of lines) {
    if (previewLines.length >= CODEMODE_OUTPUT_PREVIEW_LINES) break;
    const remaining = OUTPUT_PREVIEW_MAX_CHARS - charBudget - (previewLines.length > 0 ? 1 : 0);
    if (remaining <= 0) break;
    if (line.length > remaining) {
      previewLines.push(truncateInline(line, Math.max(16, remaining)));
      clippedAny = true;
      break;
    }
    previewLines.push(line);
    charBudget += line.length + (previewLines.length > 1 ? 1 : 0);
  }

  const hiddenLines = Math.max(0, lines.length - previewLines.length);
  return {
    fullText: cleaned,
    previewText: previewLines.join("\n"),
    totalLines: lines.length,
    hiddenLines,
    truncated: clippedAny || hiddenLines > 0,
  };
}

function mergeNestedCalls(
  detailCalls: readonly CodemodeNestedCall[],
  nestedTools: readonly ToolConversationBlock[] | undefined,
  workspacePath?: string,
): CodemodeNestedCall[] {
  if (!nestedTools || nestedTools.length === 0) return [...detailCalls];

  const byId = new Map<string, ToolConversationBlock>();
  for (const tool of nestedTools) {
    if (tool.toolCallId) byId.set(tool.toolCallId, tool);
  }
  const used = new Set<ToolConversationBlock>();

  const merged = detailCalls.map((call) => {
    let matched = byId.get(call.id);
    if (matched && used.has(matched)) matched = undefined;
    if (!matched && call.id.endsWith("/?")) {
      matched = nestedTools.find((tool) => !used.has(tool) && tool.name === call.name);
    }
    if (!matched) return call;
    used.add(matched);
    return {
      ...call,
      status: nestedCallStatusFromBlock(matched, call.status),
      durationMs: matched.durationMs ?? call.durationMs,
      toolBlock: matched,
    };
  });

  for (const tool of nestedTools) {
    if (used.has(tool)) continue;
    merged.push({
      id: tool.toolCallId || tool.id,
      name: tool.name || "tool",
      argsSummary: formatCallArgs(tool.name, tool.argumentsText, workspacePath),
      rawArgs: tool.argumentsText,
      status: nestedCallStatusFromBlock(tool),
      durationMs: tool.durationMs,
      error: tool.isError || tool.status === "failed" ? tool.output.trim() || undefined : undefined,
      toolBlock: tool,
    });
  }

  return merged;
}

function nestedCallStatusFromBlock(
  block: ToolConversationBlock,
  fallback?: CodemodeNestedCallStatus,
): CodemodeNestedCallStatus {
  if (block.status === "failed" || block.isError) return "error";
  if (block.status === "completed") return "ok";
  if (block.status === "stopped") return "cancelled";
  return fallback === "cancelled" ? "cancelled" : "running";
}

function parseNestedCalls(raw: unknown, workspacePath?: string): CodemodeNestedCall[] {
  if (!Array.isArray(raw)) return [];
  const calls: CodemodeNestedCall[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = asObject(raw[index]);
    if (!item) continue;
    const name = stringValue(item.name)?.trim();
    if (!name) continue;
    const rawStatus = stringValue(item.status) as CodemodeNestedCallStatus | undefined;
    const status: CodemodeNestedCallStatus = rawStatus && VALID_CALL_STATUSES.has(rawStatus) ? rawStatus : "ok";
    const rawArgs = stringValue(item.args) ?? "";
    const durationMs = numberValue(item.durationMs);
    const cost = numberValue(item.cost);
    const error = stringValue(item.error)?.trim() || undefined;
    calls.push({
      id: stringValue(item.id) || `${name}-${index}`,
      name,
      argsSummary: formatCallArgs(name, rawArgs, workspacePath),
      rawArgs,
      status,
      durationMs: durationMs !== undefined && durationMs >= 0 ? durationMs : undefined,
      error,
      cost: cost !== undefined && cost > 0 ? cost : undefined,
    });
  }
  return calls;
}

function formatCallArgs(toolName: string, rawArgs: string, workspacePath?: string): string {
  const trimmed = rawArgs.trim();
  if (!trimmed) return "";

  const parsed = parseJsonObject(trimmed);
  if (!parsed) return truncateInline(trimmed.replace(/\s+/g, " "), CALL_ARGS_MAX_CHARS);

  const normalizedName = toolName.trim().toLowerCase();
  const rawPath = extractPathArg(parsed);
  const displayPath = rawPath ? toRelativeDisplayPath(rawPath, workspacePath) : "";

  if (normalizedName === "grep") {
    const pattern = stringValue(parsed.pattern)?.trim();
    const parts = [pattern ? `/${pattern}/` : "", displayPath].filter(Boolean);
    if (parts.length > 0) return truncateInline(parts.join(" · "), CALL_ARGS_MAX_CHARS);
  }

  if (normalizedName === "find") {
    const pattern = stringValue(parsed.pattern)?.trim();
    const parts = [pattern ?? "", displayPath].filter(Boolean);
    if (parts.length > 0) return truncateInline(parts.join(" · "), CALL_ARGS_MAX_CHARS);
  }

  if (normalizedName === "bash" || normalizedName === "powershell") {
    const command = (stringValue(parsed.command) ?? stringValue(parsed.cmd))?.replace(/\s+/g, " ").trim();
    if (command) return truncateInline(command, CALL_ARGS_MAX_CHARS);
  }

  if (normalizedName === "tool_search") {
    const query = stringValue(parsed.query)?.trim();
    if (query) return truncateInline(query, CALL_ARGS_MAX_CHARS);
  }

  if (displayPath) {
    const offset = numberValue(parsed.offset);
    const limit = numberValue(parsed.limit);
    if (normalizedName === "read" && (offset !== undefined || limit !== undefined)) {
      const start = offset ?? 1;
      const range = limit !== undefined ? `L${start}-${start + Math.max(0, limit - 1)}` : `L${start}+`;
      return truncateInline(`${displayPath} (${range})`, CALL_ARGS_MAX_CHARS);
    }
    return truncateInline(displayPath, CALL_ARGS_MAX_CHARS);
  }

  const compact = trimmed.replace(/\s+/g, " ");
  return compact === "{}" ? "" : truncateInline(compact, CALL_ARGS_MAX_CHARS);
}

function extractInferredTools(code: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const pattern = /\b(tools|models)\.([A-Za-z_$][A-Za-z0-9_$]*)/g;
  for (const match of code.matchAll(pattern)) {
    const namespace = match[1];
    const member = match[2];
    if (!namespace || !member) continue;
    const label = namespace === "models" ? `models.${member}` : member;
    if (seen.has(label)) continue;
    seen.add(label);
    found.push(label);
    if (found.length >= 8) break;
  }
  return found;
}

function buildHeaderSummary(
  calls: readonly CodemodeNestedCall[],
  script: CodemodeScriptPreview | undefined,
  inferredTools: readonly string[],
): string {
  const parts: string[] = [];
  if (calls.length > 0) {
    const failed = calls.filter((call) => call.status === "error").length;
    parts.push(`${calls.length} 次调用${failed > 0 ? `（${failed} 失败）` : ""}`);
  } else if (inferredTools.length > 0) {
    const head = inferredTools.slice(0, 3).join(", ");
    parts.push(inferredTools.length > 3 ? `${head} 等` : head);
  }
  if (script) {
    parts.push(`${script.totalLines} 行脚本`);
  }
  return parts.join(" · ");
}

function formatOptionsSummary(raw: string): string | undefined {
  const parsed = parseJsonObject(raw);
  if (!parsed) return truncateInline(raw, 48);
  const parts: string[] = [];
  const timeoutMs = numberValue(parsed.timeoutMs);
  if (timeoutMs !== undefined && timeoutMs > 0) {
    parts.push(timeoutMs >= 1000 ? `timeout ${(timeoutMs / 1000).toFixed(timeoutMs % 1000 === 0 ? 0 : 1)}s` : `timeout ${Math.round(timeoutMs)}ms`);
  }
  const maxOutputTokens = numberValue(parsed.maxOutputTokens);
  if (maxOutputTokens !== undefined && maxOutputTokens > 0) {
    parts.push(`maxOutput ${Math.round(maxOutputTokens)}`);
  }
  if (parts.length > 0) return parts.join(" · ");
  return truncateInline(raw, 48);
}

function sumCallCost(calls: readonly CodemodeNestedCall[]): number | undefined {
  let total = 0;
  for (const call of calls) {
    if (call.cost) total += call.cost;
  }
  return total > 0 ? total : undefined;
}

function extractPathArg(args: JsonObject): string | undefined {
  for (const key of PATH_ARG_KEYS) {
    const value = stringValue(args[key])?.trim();
    if (value) return value;
  }
  return undefined;
}

function truncateInline(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(1, maxChars - 3))}...`;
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

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
