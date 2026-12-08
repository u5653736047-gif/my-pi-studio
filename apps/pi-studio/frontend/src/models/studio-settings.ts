import type { ModelSelection } from "./model";
import type { TerminalSettings } from "./terminal";

export const studioSettingsVersion = 1;

export type StudioTheme = "light" | "dark";

export type StudioToolExpansion = "collapsed" | "expanded";

export interface StudioToolDisplaySettings {
  successExpansion: StudioToolExpansion | null;
  failureExpansion: StudioToolExpansion | null;
}

export interface StudioUpdateSettings {
  prereleases: boolean;
}

export interface StudioSettings {
  version: number;
  theme: StudioTheme | null;
  defaultModel: ModelSelection | null;
  selectedAgentPresetId: string | null;
  testModelAccepted: boolean;
  toolDisplay: StudioToolDisplaySettings;
  terminal: TerminalSettings;
  updates: StudioUpdateSettings;
}
