import { resolveViewOverflow, viewOverflowMaxLevel, visibleViews } from "./view-overflow";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

const titleWidth = 300;
const buttonWidth = 28;
const overflowButtonWidth = 28;

function levelFor(available: number): number {
  let level = 0;
  return resolveViewOverflow(
    0,
    (next) => {
      level = next;
    },
    () => {
      const buttons = level === 0 ? 3 : level === 1 ? 1 : 0;
      const used = titleWidth + buttons * buttonWidth + (level > 0 ? overflowButtonWidth : 0);
      return used > available;
    },
  );
}

assertEqual(viewOverflowMaxLevel, 2, "supports three levels");
assertEqual(levelFor(500), 0, "keeps every button when they fit");
assertEqual(levelFor(384), 0, "keeps every button at the exact width");
assertEqual(levelFor(380), 1, "keeps only the active view when one button must go");
assertEqual(levelFor(330), 2, "collapses every button when only the overflow button fits");
assertEqual(levelFor(250), 2, "collapses every button on a very narrow window");

assertEqual(visibleViews(0, "files").length, 3, "shows every view at level 0");
assertEqual(visibleViews(1, "files").join(","), "files", "shows only the active view at level 1");
assertEqual(visibleViews(2, "files").length, 0, "shows no view at level 2");

console.log("view overflow tests passed");
