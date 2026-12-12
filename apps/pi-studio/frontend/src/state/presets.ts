import type { AgentPreset, AgentPresetInput } from "../models/preset";

export type ToolOption = {
  id: string;
  label: string;
  description: string;
};

export const agentPresetStorageKey = "pi-studio.agent-preset";

export const builtinToolOptions: readonly ToolOption[] = [
  { id: "read", label: "读取文件", description: "读取文本和图片文件内容" },
  { id: "edit", label: "编辑文件", description: "按精确片段修改文件内容" },
  { id: "write", label: "写入文件", description: "创建或覆盖文件内容" },
  { id: "bash", label: "Bash 命令", description: "运行 Bash 命令行任务" },
  { id: "powershell", label: "PowerShell 命令", description: "运行 PowerShell 命令行任务" },
  { id: "grep", label: "内容搜索", description: "按关键字或正则搜索文件内容" },
  { id: "find", label: "文件查找", description: "按路径模式查找文件" },
  { id: "ls", label: "目录列表", description: "列出目录中的文件和子目录" },
];

export const extensionToolOptions: readonly ToolOption[] = [
  { id: "codemode", label: "Codemode", description: "在 QuickJS 沙箱中运行脚本并组合调用工具" },
  { id: "tool_search", label: "Tool Search", description: "按需搜索并加载延迟暴露的工具" },
];

export const defaultNewPresetTools: readonly string[] = ["read", "bash", "edit", "write"];
export const defaultFallbackTools: readonly string[] = ["read", "bash", "edit", "write"];
// 旧版本的默认工具集，只用于识别旧会话的默认标签。
const legacyFallbackTools: readonly string[] = ["ls"];
export const defaultPresetLabel = "默认工具";
export const customPresetLabel = "自定义预设";

const canonicalToolOrder: readonly string[] = [
  "read",
  "bash",
  "powershell",
  "edit",
  "write",
  "grep",
  "find",
  "ls",
  "codemode",
  "tool_search",
];

const supportedToolSet = new Set<string>(canonicalToolOrder);
const builtinToolSet = new Set<string>(builtinToolOptions.map((item) => item.id));
const maxPresetNameLength = 80;

export function normalizePresetName(raw: string): string {
  return raw.replace(/[\r\n]+/g, " ").trim();
}

export function normalizePresetTools(tools: readonly string[]): string[] {
  const selected = new Set<string>();
  for (const raw of tools) {
    const name = raw.trim();
    if (supportedToolSet.has(name)) {
      selected.add(name);
    }
  }
  return canonicalToolOrder.filter((name) => selected.has(name));
}

export function buildPresetTools(
  builtinTools: Iterable<string>,
  extensions: { codemode: boolean; toolSearch: boolean },
): string[] {
  const combined: string[] = [];
  for (const name of builtinTools) {
    if (builtinToolSet.has(name)) combined.push(name);
  }
  if (extensions.codemode) combined.push("codemode");
  if (extensions.toolSearch) combined.push("tool_search");
  return normalizePresetTools(combined);
}

export function splitPresetTools(tools: readonly string[]): {
  builtin: Set<string>;
  codemode: boolean;
  toolSearch: boolean;
} {
  const normalized = normalizePresetTools(tools);
  const builtin = new Set<string>();
  let codemode = false;
  let toolSearch = false;
  for (const name of normalized) {
    if (name === "codemode") {
      codemode = true;
    } else if (name === "tool_search") {
      toolSearch = true;
    } else if (builtinToolSet.has(name)) {
      builtin.add(name);
    }
  }
  return { builtin, codemode, toolSearch };
}

export function validatePresetInput(
  input: AgentPresetInput,
  existing: readonly AgentPreset[],
  editingId?: string,
): string {
  const name = normalizePresetName(input.name);
  if (!name) return "预设名称不能为空";
  if (Array.from(name).length > maxPresetNameLength) {
    return `预设名称不能超过 ${maxPresetNameLength} 个字符`;
  }
  const normalizedName = name.toLowerCase();
  const duplicate = existing.some(
    (preset) => preset.id !== editingId && preset.name.trim().toLowerCase() === normalizedName,
  );
  if (duplicate) return "已存在同名预设";
  if (normalizePresetTools(input.tools).length === 0) {
    return "至少选择一个工具";
  }
  return "";
}

export function resolveSelectedPresetId(
  storedId: string | null | undefined,
  presets: readonly AgentPreset[],
): string | null {
  const id = storedId?.trim() ?? "";
  if (!id) return null;
  return presets.some((preset) => preset.id === id) ? id : null;
}

export type PresetToolSummary = {
  tools: string[];
  visibleTools: string[];
  hiddenCount: number;
};

export function presetToolSummary(tools: readonly string[]): PresetToolSummary {
  const normalized = normalizePresetTools(tools);
  const visibleTools = normalized.length <= 5 ? normalized : normalized.slice(0, 4);
  return {
    tools: normalized,
    visibleTools,
    hiddenCount: normalized.length - visibleTools.length,
  };
}

export function summarizePresetTools(tools: readonly string[]): string {
  const summary = presetToolSummary(tools);
  if (summary.tools.length === 0) return "未配置工具";
  if (summary.hiddenCount === 0) return summary.visibleTools.join(", ");
  return `${summary.visibleTools.join(", ")} 等 ${summary.tools.length} 项`;
}

export function resolveSessionPresetName(
  session: { presetName?: string; tools?: readonly string[] },
  presets: readonly AgentPreset[],
): string {
  const storedName = normalizePresetName(session.presetName ?? "");
  if (storedName) return storedName;

  const sessionTools = session.tools && session.tools.length > 0
    ? normalizePresetTools(session.tools)
    : [...defaultFallbackTools];
  const matched = presets.find((preset) => sameTools(normalizePresetTools(preset.tools), sessionTools));
  if (matched) return matched.name;
  if (sameTools(sessionTools, defaultFallbackTools) || sameTools(sessionTools, legacyFallbackTools)) {
    return defaultPresetLabel;
  }
  return customPresetLabel;
}

function sameTools(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((tool, index) => tool === b[index]);
}
