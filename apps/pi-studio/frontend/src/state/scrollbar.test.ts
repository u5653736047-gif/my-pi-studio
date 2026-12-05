import {
  computeScrollbarMetrics,
  isPointerNearRightEdge,
  SCROLLBAR_MIN_THUMB_HEIGHT,
  SCROLLBAR_PROXIMITY_PX,
  scrollTopFromThumbOffset,
} from "./scrollbar";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertClose(actual: number, expected: number, message: string): void {
  if (Math.abs(actual - expected) > 0.01) {
    throw new Error(`${message}: expected ${expected}, got ${actual}`);
  }
}

const nonScrollable = computeScrollbarMetrics({
  scrollHeight: 400,
  clientHeight: 400,
  scrollTop: 0,
  trackHeight: 388,
});
assertEqual(nonScrollable.scrollable, false, "non-overflowing viewport is not scrollable");
assertEqual(nonScrollable.thumbHeight, 0, "non-overflowing viewport has zero thumb height");

const halfway = computeScrollbarMetrics({
  scrollHeight: 2000,
  clientHeight: 500,
  scrollTop: 750,
  trackHeight: 400,
});
assertEqual(halfway.scrollable, true, "overflowing viewport is scrollable");
assertClose(halfway.thumbHeight, 100, "thumb height matches viewport ratio");
assertClose(halfway.thumbOffset, 150, "thumb offset matches halfway scroll ratio");
assertClose(scrollTopFromThumbOffset(150, halfway), 750, "maps thumb offset back to scrollTop");
assertClose(scrollTopFromThumbOffset(-20, halfway), 0, "clamps negative thumb offset to top");
assertClose(scrollTopFromThumbOffset(999, halfway), 1500, "clamps excess thumb offset to bottom");

const veryLong = computeScrollbarMetrics({
  scrollHeight: 50000,
  clientHeight: 500,
  scrollTop: 49500,
  trackHeight: 400,
});
assertEqual(veryLong.thumbHeight, SCROLLBAR_MIN_THUMB_HEIGHT, "enforces minimum thumb height");
assertClose(veryLong.thumbOffset, 400 - SCROLLBAR_MIN_THUMB_HEIGHT, "pins thumb to bottom at max scroll");

assertEqual(isPointerNearRightEdge(950, 1000), true, "detects pointer within default proximity zone");
assertEqual(
  isPointerNearRightEdge(1000 - SCROLLBAR_PROXIMITY_PX, 1000),
  true,
  "includes exact proximity boundary",
);
assertEqual(
  isPointerNearRightEdge(1000 - SCROLLBAR_PROXIMITY_PX - 1, 1000),
  false,
  "hides scrollbar when pointer moves past proximity boundary",
);
assertEqual(isPointerNearRightEdge(1001, 1000), false, "ignores pointer outside right edge");

console.log("scrollbar state tests passed");
