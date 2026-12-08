import type { StudioTheme } from "../models/studio-settings";

export type ThemeMode = StudioTheme;

export type ThemeOption = {
  value: ThemeMode;
  label: string;
};

export const themeStorageKey = "pi-studio.theme";

export const themeOptions: readonly ThemeOption[] = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

export function parseThemeMode(raw: string | null | undefined): ThemeMode | null {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === "light" || normalized === "dark") return normalized;
  return null;
}

export function resolveThemeMode(stored: string | null | undefined, prefersDark: boolean): ThemeMode {
  return parseThemeMode(stored) ?? (prefersDark ? "dark" : "light");
}
