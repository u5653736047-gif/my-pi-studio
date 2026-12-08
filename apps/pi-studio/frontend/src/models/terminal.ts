export type TerminalDefaultTool = "none" | "bash" | "powershell";

export interface TerminalSettings {
  defaultTool: TerminalDefaultTool;
  bashPath: string;
  powerShellPath: string;
}
