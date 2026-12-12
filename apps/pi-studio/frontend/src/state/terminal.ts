import type { TerminalDefaultTool, TerminalSettings } from "../models/terminal";

export const defaultTerminalSettings: TerminalSettings = {
  defaultTool: "none",
  bashPath: "",
  powerShellPath: "",
};

export const terminalDefaultToolOptions: readonly { value: TerminalDefaultTool; label: string }[] = [
  { value: "none", label: "跟随 Pi 默认" },
  { value: "powershell", label: "PowerShell" },
  { value: "bash", label: "Bash" },
];

export function parseTerminalDefaultTool(raw: unknown): TerminalDefaultTool | null {
  return raw === "none" || raw === "bash" || raw === "powershell" ? raw : null;
}

function normalizeTerminalPath(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

export function normalizeTerminalSettings(raw: unknown): TerminalSettings {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ...defaultTerminalSettings };
  }
  const record = raw as Record<string, unknown>;
  return {
    defaultTool: parseTerminalDefaultTool(record.defaultTool) ?? "none",
    bashPath: normalizeTerminalPath(record.bashPath),
    powerShellPath: normalizeTerminalPath(record.powerShellPath),
  };
}

export function looksLikeWindowsAbsolutePath(path: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("\\\\");
}

export function validateTerminalSettingsInput(input: TerminalSettings): string {
  if (!parseTerminalDefaultTool(input.defaultTool)) {
    return "默认终端无效";
  }
  if (input.bashPath && !looksLikeWindowsAbsolutePath(input.bashPath)) {
    return "Bash 路径必须是绝对路径";
  }
  if (input.powerShellPath && !looksLikeWindowsAbsolutePath(input.powerShellPath)) {
    return "PowerShell 路径必须是绝对路径";
  }
  return "";
}
