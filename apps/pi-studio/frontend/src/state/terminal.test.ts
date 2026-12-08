import {
  defaultTerminalSettings,
  looksLikeWindowsAbsolutePath,
  normalizeTerminalSettings,
  parseTerminalDefaultTool,
  validateTerminalSettingsInput,
} from "./terminal";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
}

assertEqual(parseTerminalDefaultTool("none"), "none", "parse none");
assertEqual(parseTerminalDefaultTool("bash"), "bash", "parse bash");
assertEqual(parseTerminalDefaultTool("powershell"), "powershell", "parse powershell");
assertEqual(parseTerminalDefaultTool("fish"), null, "unknown tool rejected");
assertEqual(parseTerminalDefaultTool(""), null, "empty tool rejected");
assertEqual(parseTerminalDefaultTool(5), null, "non-string tool rejected");

const fallback = normalizeTerminalSettings(undefined);
assertEqual(fallback.defaultTool, "none", "missing settings use none");
assertEqual(fallback.bashPath, "", "missing settings use empty bash path");
assertEqual(fallback.powerShellPath, "", "missing settings use empty powershell path");

const normalized = normalizeTerminalSettings({
  defaultTool: "powershell",
  bashPath: "  C:\\tools\\bash.exe  ",
  powerShellPath: "C:\\pwsh\\pwsh.exe",
});
assertEqual(normalized.defaultTool, "powershell", "settings keep valid tool");
assertEqual(normalized.bashPath, "C:\\tools\\bash.exe", "paths are trimmed");
assertEqual(normalized.powerShellPath, "C:\\pwsh\\pwsh.exe", "powershell path kept");

const unknownTool = normalizeTerminalSettings({ defaultTool: "fish" });
assertEqual(unknownTool.defaultTool, "none", "unknown tool falls back to none");

const wrongTypes = normalizeTerminalSettings({ defaultTool: 1, bashPath: 2, powerShellPath: null });
assertEqual(wrongTypes.defaultTool, "none", "non-string tool falls back to none");
assertEqual(wrongTypes.bashPath, "", "non-string bash path becomes empty");
assertEqual(wrongTypes.powerShellPath, "", "null powershell path becomes empty");

assertEqual(looksLikeWindowsAbsolutePath("C:\\tools\\bash.exe"), true, "drive path is absolute");
assertEqual(looksLikeWindowsAbsolutePath("c:/tools/bash.exe"), true, "slash drive path is absolute");
assertEqual(looksLikeWindowsAbsolutePath("\\\\server\\share\\bash.exe"), true, "UNC path is absolute");
assertEqual(looksLikeWindowsAbsolutePath("bash.exe"), false, "bare name is not absolute");
assertEqual(looksLikeWindowsAbsolutePath("tools\\bash.exe"), false, "relative path is not absolute");
assertEqual(looksLikeWindowsAbsolutePath("\\bash.exe"), false, "rooted path without drive is not absolute");

assertEqual(
  validateTerminalSettingsInput({ ...defaultTerminalSettings }),
  "",
  "default settings are valid",
);
assertEqual(
  validateTerminalSettingsInput({ defaultTool: "bash", bashPath: "C:\\tools\\bash.exe", powerShellPath: "" }),
  "",
  "absolute paths are valid",
);
assertEqual(
  validateTerminalSettingsInput({ defaultTool: "none", bashPath: "bash.exe", powerShellPath: "" }),
  "Bash 路径必须是绝对路径",
  "relative bash path rejected",
);
assertEqual(
  validateTerminalSettingsInput({ defaultTool: "none", bashPath: "", powerShellPath: "pwsh.exe" }),
  "PowerShell 路径必须是绝对路径",
  "relative powershell path rejected",
);

console.log("terminal settings tests passed");
