import { parseThemeMode, resolveThemeMode, themeOptions } from "./theme";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

assertEqual(parseThemeMode("light"), "light", "parse light theme");
assertEqual(parseThemeMode("dark"), "dark", "parse dark theme");
assertEqual(parseThemeMode("  DARK "), "dark", "parse trimmed uppercase theme");
assertEqual(parseThemeMode(""), null, "parse empty theme");
assertEqual(parseThemeMode("system"), null, "reject unsupported theme");
assertEqual(parseThemeMode(null), null, "reject null theme");
assertEqual(parseThemeMode(undefined), null, "reject undefined theme");

assertEqual(resolveThemeMode("light", true), "light", "stored light overrides dark system");
assertEqual(resolveThemeMode("dark", false), "dark", "stored dark overrides light system");
assertEqual(resolveThemeMode(null, true), "dark", "missing stored theme uses dark system");
assertEqual(resolveThemeMode(null, false), "light", "missing stored theme uses light system");
assertEqual(resolveThemeMode("invalid", true), "dark", "invalid stored theme falls back to system");

assertEqual(
  themeOptions.map((option) => option.value).join(","),
  "light,dark",
  "theme options expose light and dark",
);

console.log("theme state tests passed");
