import type { AgentPreset } from "../models/preset";
import {
  buildPresetTools,
  builtinToolOptions,
  extensionToolOptions,
  normalizePresetName,
  normalizePresetTools,
  resolveSelectedPresetId,
  splitPresetTools,
  summarizePresetTools,
  validatePresetInput,
} from "./presets";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

assertEqual(builtinToolOptions.length, 8, "exposes 8 builtin tools");
assertEqual(extensionToolOptions.length, 2, "exposes 2 extension tools");

assertEqual(
  normalizePresetTools(["tool_search", "ls", "read", "unknown", "read", "codemode"]).join(","),
  "read,ls,codemode,tool_search",
  "normalizes, filters unknown tools, deduplicates, and sorts canonically",
);

assertEqual(
  buildPresetTools(["write", "read", "codemode"], { codemode: true, toolSearch: false }).join(","),
  "read,write,codemode",
  "builds tools from builtin set and extension switches",
);

assertEqual(
  buildPresetTools([], { codemode: false, toolSearch: true }).join(","),
  "tool_search",
  "allows extension-only tool list",
);

const split = splitPresetTools(["read", "grep", "codemode", "tool_search"]);
assertEqual(Array.from(split.builtin).join(","), "read,grep", "splits builtin tools");
assertEqual(split.codemode, true, "detects codemode enabled");
assertEqual(split.toolSearch, true, "detects tool_search enabled");

assertEqual(normalizePresetName("  编码\n助手  "), "编码 助手", "normalizes preset name");

const existing: AgentPreset[] = [
  {
    id: "p-1",
    name: "编码助手",
    tools: ["read", "bash", "edit", "write"],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
];

assertEqual(
  validatePresetInput({ name: "   ", tools: ["read"] }, existing),
  "预设名称不能为空",
  "rejects empty preset name",
);
assertEqual(
  validatePresetInput({ name: "编码助手", tools: ["read"] }, existing),
  "已存在同名预设",
  "rejects duplicate preset name",
);
assertEqual(
  validatePresetInput({ name: "编码助手", tools: ["read"] }, existing, "p-1"),
  "",
  "allows keeping same name when editing same preset",
);
assertEqual(
  validatePresetInput({ name: "新预设", tools: [] }, existing),
  "至少选择一个工具",
  "rejects empty tools",
);
assertEqual(
  validatePresetInput({ name: "只读分析", tools: ["read", "ls"] }, existing),
  "",
  "accepts valid preset input",
);

assertEqual(resolveSelectedPresetId("p-1", existing), "p-1", "keeps existing preset id");
assertEqual(resolveSelectedPresetId("p-missing", existing), null, "clears deleted preset id");
assertEqual(resolveSelectedPresetId(null, existing), null, "handles null preset id");

assertEqual(summarizePresetTools(["read", "ls"]), "read, ls", "summarizes short list");
assertEqual(
  summarizePresetTools(["read", "bash", "powershell", "edit", "write", "ls"]),
  "read, bash, powershell, edit 等 6 项",
  "summarizes long list",
);

console.log("preset state tests passed");
