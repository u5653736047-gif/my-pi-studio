import {
  defaultToolDisplaySettings,
  parseStoredToolDisplaySettings,
  parseToolDisplaySettings,
  serializeToolDisplaySettings,
} from "./tool-display-settings";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
}

assertEqual(parseToolDisplaySettings(null), defaultToolDisplaySettings, "missing settings use defaults");
assertEqual(parseToolDisplaySettings("bad json"), defaultToolDisplaySettings, "bad settings use defaults");
const settings = {
  successExpansion: "expanded" as const,
  failureExpansion: "collapsed" as const,
};
const roundTrip = parseToolDisplaySettings(serializeToolDisplaySettings(settings));
assertEqual(roundTrip.successExpansion, settings.successExpansion, "settings round trip success expansion");
assertEqual(roundTrip.failureExpansion, settings.failureExpansion, "settings round trip failure expansion");
assertEqual(
  parseToolDisplaySettings(JSON.stringify({ successExpansion: "invalid", failureExpansion: "expanded" })).failureExpansion,
  "expanded",
  "valid fields survive invalid fields",
);
assertEqual(
  parseStoredToolDisplaySettings(JSON.stringify({ successExpansion: "expanded" })).successExpansion,
  "expanded",
  "stored parser keeps valid partial success expansion",
);
assertEqual(
  parseStoredToolDisplaySettings(JSON.stringify({ successExpansion: "expanded" })).failureExpansion,
  null,
  "stored parser keeps missing failure expansion empty",
);
assertEqual(
  parseStoredToolDisplaySettings("bad json").successExpansion,
  null,
  "stored parser keeps bad json empty",
);

console.log("tool display settings tests passed");
