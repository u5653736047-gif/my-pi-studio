import type { StudioToolDisplaySettings, StudioToolExpansion } from "../models/studio-settings";

export type ToolExpansionPreference = StudioToolExpansion;
export type StoredToolDisplaySettings = StudioToolDisplaySettings;

export type ToolDisplaySettings = {
  successExpansion: ToolExpansionPreference;
  failureExpansion: ToolExpansionPreference;
};

export const toolDisplayStorageKey = "pi-studio.tool-display";

export const defaultToolDisplaySettings: ToolDisplaySettings = {
  successExpansion: "collapsed",
  failureExpansion: "collapsed",
};

export function parseToolExpansionPreference(raw: unknown): ToolExpansionPreference | null {
  return raw === "collapsed" || raw === "expanded" ? raw : null;
}

export function parseStoredToolDisplaySettings(raw: string | null | undefined): StoredToolDisplaySettings {
  const empty: StoredToolDisplaySettings = {
    successExpansion: null,
    failureExpansion: null,
  };
  if (!raw) return empty;
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return empty;
    const record = value as Record<string, unknown>;
    return {
      successExpansion: parseToolExpansionPreference(record.successExpansion),
      failureExpansion: parseToolExpansionPreference(record.failureExpansion),
    };
  } catch {
    return empty;
  }
}

export function parseToolDisplaySettings(raw: string | null | undefined): ToolDisplaySettings {
  if (!raw) return defaultToolDisplaySettings;
  try {
    JSON.parse(raw);
  } catch {
    return defaultToolDisplaySettings;
  }
  const stored = parseStoredToolDisplaySettings(raw);
  return {
    successExpansion: stored.successExpansion ?? defaultToolDisplaySettings.successExpansion,
    failureExpansion: stored.failureExpansion ?? defaultToolDisplaySettings.failureExpansion,
  };
}

export function serializeToolDisplaySettings(settings: ToolDisplaySettings): string {
  return JSON.stringify(settings);
}
