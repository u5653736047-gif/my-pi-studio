import {
  effectiveToolDisplaySettings,
  emptyStudioSettings,
  parseStoredModelSelection,
  studioSettingsFromLegacy,
  type LegacyStudioSettingsValues,
} from "./studio-settings";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertDeepEqual(actual: unknown, expected: unknown, message: string): void {
  const actualText = JSON.stringify(actual);
  const expectedText = JSON.stringify(expected);
  if (actualText !== expectedText) {
    throw new Error(`${message}: expected ${expectedText}, got ${actualText}`);
  }
}

function legacyValues(update: Partial<LegacyStudioSettingsValues> = {}): LegacyStudioSettingsValues {
  return {
    theme: null,
    defaultModel: null,
    selectedAgentPresetId: null,
    testModelAccepted: null,
    toolDisplay: null,
    ...update,
  };
}

const legacyModel = {
  providerId: "openai",
  modelId: "gpt-5",
  thinkingLevel: "high",
};
const migrated = studioSettingsFromLegacy(legacyValues({
  theme: "dark",
  defaultModel: JSON.stringify(legacyModel),
  selectedAgentPresetId: "preset-1",
  testModelAccepted: "1",
  toolDisplay: JSON.stringify({ successExpansion: "expanded", failureExpansion: "collapsed" }),
}));
assertEqual(migrated.theme, "dark", "migration reads theme");
assertDeepEqual(migrated.defaultModel, legacyModel, "migration reads model selection");
assertEqual(migrated.selectedAgentPresetId, "preset-1", "migration reads agent preset");
assertEqual(migrated.testModelAccepted, true, "migration reads test model acceptance");
assertEqual(migrated.toolDisplay.successExpansion, "expanded", "migration reads success expansion");
assertEqual(migrated.toolDisplay.failureExpansion, "collapsed", "migration reads failure expansion");

const empty = studioSettingsFromLegacy(legacyValues());
assertDeepEqual(empty, emptyStudioSettings(), "empty legacy values produce empty settings");

const invalidLegacy = studioSettingsFromLegacy(legacyValues({
  theme: "system",
  defaultModel: "bad json",
  selectedAgentPresetId: "  ",
  testModelAccepted: "yes",
  toolDisplay: JSON.stringify({ successExpansion: "invalid" }),
}));
assertEqual(invalidLegacy.theme, null, "invalid legacy theme is empty");
assertEqual(invalidLegacy.defaultModel, null, "invalid legacy model is empty");
assertEqual(invalidLegacy.selectedAgentPresetId, null, "blank legacy preset is empty");
assertEqual(invalidLegacy.testModelAccepted, false, "invalid legacy test flag is false");
assertEqual(invalidLegacy.toolDisplay.successExpansion, null, "invalid legacy tool field is empty");

assertDeepEqual(
  parseStoredModelSelection(JSON.stringify({ providerId: " p ", modelId: " m ", thinkingLevel: " low " })),
  { providerId: "p", modelId: "m", thinkingLevel: "low" },
  "model selection parser trims values",
);
assertEqual(
  parseStoredModelSelection(JSON.stringify({ providerId: "p", modelId: "m" })),
  null,
  "model selection parser requires a thinking level",
);
assertDeepEqual(
  effectiveToolDisplaySettings({ successExpansion: null, failureExpansion: "expanded" }),
  { successExpansion: "collapsed", failureExpansion: "expanded" },
  "effective tool settings use defaults only for missing values",
);

console.log("studio settings tests passed");
