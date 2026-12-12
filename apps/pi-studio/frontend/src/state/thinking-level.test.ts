import { clampRatio, levelIndexForRatio, ratioForLevelIndex } from "./thinking-level";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

assertEqual(clampRatio(-0.4), 0, "clamps a negative ratio to the first level");
assertEqual(clampRatio(1.6), 1, "clamps a ratio beyond the last level");
assertEqual(clampRatio(Number.NaN), 0, "treats a missing ratio as the first level");
assertEqual(clampRatio(0.42), 0.42, "keeps a ratio inside the range");

assertEqual(ratioForLevelIndex(0, 5), 0, "puts the first level at the start");
assertEqual(ratioForLevelIndex(4, 5), 1, "puts the last level at the end");
assertEqual(ratioForLevelIndex(2, 5), 0.5, "puts the middle level in the middle");
assertEqual(ratioForLevelIndex(0, 1), 0.5, "centers a single level");
assertEqual(ratioForLevelIndex(3, 4), 1, "puts the last of four levels at the end");

assertEqual(levelIndexForRatio(0, 5), 0, "reads the start as the first level");
assertEqual(levelIndexForRatio(1, 5), 4, "reads the end as the last level");
assertEqual(levelIndexForRatio(0.5, 5), 2, "snaps the middle to the middle level");
assertEqual(levelIndexForRatio(0.62, 5), 2, "snaps 0.62 down to the nearest level");
assertEqual(levelIndexForRatio(0.63, 5), 3, "snaps 0.63 up to the nearest level");
assertEqual(levelIndexForRatio(0.9, 4), 3, "snaps a long drag to the last of four levels");
assertEqual(levelIndexForRatio(0.5, 1), 0, "keeps a single level at index zero");

const counts = [1, 2, 3, 4, 5, 6, 7];
for (const count of counts) {
  for (let index = 0; index < count; index += 1) {
    assertEqual(
      levelIndexForRatio(ratioForLevelIndex(index, count), count),
      index,
      `round-trips level ${index} of ${count}`,
    );
  }
}

assertEqual(levelIndexForRatio(1.8, 5), 4, "clamps a ratio beyond the end before snapping");
assertEqual(levelIndexForRatio(-0.3, 5), 0, "clamps a ratio before the start before snapping");
assertEqual(levelIndexForRatio(Number.NaN, 5), 0, "treats a missing ratio as the first level");
