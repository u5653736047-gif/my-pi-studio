export type ToolExpansionPreference = "collapsed" | "expanded";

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

export function parseToolDisplaySettings(raw: string | null | undefined): ToolDisplaySettings {
  if (!raw) return defaultToolDisplaySettings;
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return defaultToolDisplaySettings;
    const record = value as Record<string, unknown>;
    return {
      successExpansion: parseToolExpansionPreference(record.successExpansion) ?? defaultToolDisplaySettings.successExpansion,
      failureExpansion: parseToolExpansionPreference(record.failureExpansion) ?? defaultToolDisplaySettings.failureExpansion,
    };
  } catch {
    return defaultToolDisplaySettings;
  }
}

export function serializeToolDisplaySettings(settings: ToolDisplaySettings): string {
  return JSON.stringify(settings);
}
