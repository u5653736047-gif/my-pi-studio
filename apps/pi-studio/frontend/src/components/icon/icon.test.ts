import { builtinToolOptions, extensionToolOptions } from "../../state/presets";
import { agentPresetIconName, iconNameForTool } from "./icon";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

const expectedToolIcons: Readonly<Record<string, string>> = {
  read: "file-text",
  edit: "file-diff",
  write: "file-plus",
  bash: "terminal",
  powershell: "square-terminal",
  grep: "text-search",
  find: "folder-search",
  ls: "list-tree",
  codemode: "code",
  tool_search: "search",
};

for (const option of [...builtinToolOptions, ...extensionToolOptions]) {
  const iconName = iconNameForTool(option.id);
  if (iconName === "wrench") {
    throw new Error(`${option.id} must not use the fallback wrench icon`);
  }
  if (iconName !== expectedToolIcons[option.id]) {
    throw new Error(`${option.id} uses ${iconName}, expected ${expectedToolIcons[option.id]}`);
  }
}

assertEqual(iconNameForTool("ls"), "list-tree", "maps ls to the directory tree icon");
assertEqual(iconNameForTool("find"), "folder-search", "maps find to the folder search icon");
assertEqual(agentPresetIconName, "bot", "uses the robot icon for Agent presets");
assertEqual(iconNameForTool("unknown-tool"), "wrench", "falls back to wrench for unknown tools");

console.log("icon tests passed");
