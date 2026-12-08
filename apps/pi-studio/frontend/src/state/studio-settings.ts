import type { ModelSelection } from "../models/model";
import {
  studioSettingsVersion,
  type StudioSettings,
  type StudioToolDisplaySettings,
} from "../models/studio-settings";
import { defaultTerminalSettings } from "./terminal";
import { parseThemeMode } from "./theme";
import {
  defaultToolDisplaySettings,
  parseStoredToolDisplaySettings,
  type ToolDisplaySettings,
} from "./tool-display-settings";

export type LegacyStudioSettingsValues = {
  theme: string | null;
  defaultModel: string | null;
  selectedAgentPresetId: string | null;
  testModelAccepted: string | null;
  toolDisplay: string | null;
};

export function emptyStudioSettings(): StudioSettings {
  return {
    version: studioSettingsVersion,
    theme: null,
    defaultModel: null,
    selectedAgentPresetId: null,
    testModelAccepted: false,
    toolDisplay: {
      successExpansion: null,
      failureExpansion: null,
    },
    terminal: { ...defaultTerminalSettings },
    updates: { prereleases: false },
  };
}

export function parseStoredModelSelection(raw: string | null | undefined): ModelSelection | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    const providerId = typeof value.providerId === "string" ? value.providerId.trim() : "";
    const modelId = typeof value.modelId === "string" ? value.modelId.trim() : "";
    const thinkingLevel = typeof value.thinkingLevel === "string" ? value.thinkingLevel.trim() : "";
    if (!providerId || !modelId || !thinkingLevel) return null;
    return { providerId, modelId, thinkingLevel };
  } catch {
    return null;
  }
}

export function studioSettingsFromLegacy(values: LegacyStudioSettingsValues): StudioSettings {
  const settings = emptyStudioSettings();
  settings.theme = parseThemeMode(values.theme);
  settings.defaultModel = parseStoredModelSelection(values.defaultModel);
  const presetId = values.selectedAgentPresetId?.trim() ?? "";
  settings.selectedAgentPresetId = presetId || null;
  settings.testModelAccepted = values.testModelAccepted === "1";
  settings.toolDisplay = parseStoredToolDisplaySettings(values.toolDisplay);
  return settings;
}

export function effectiveToolDisplaySettings(stored: StudioToolDisplaySettings): ToolDisplaySettings {
  return {
    successExpansion: stored.successExpansion ?? defaultToolDisplaySettings.successExpansion,
    failureExpansion: stored.failureExpansion ?? defaultToolDisplaySettings.failureExpansion,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
