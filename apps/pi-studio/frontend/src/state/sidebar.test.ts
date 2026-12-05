import {
  clampSidebarWidth,
  defaultSidebarWidth,
  maxSidebarWidth,
  parseStoredSidebarWidth,
  resolveSidebarDrag,
  SIDEBAR_COLLAPSE_THRESHOLD,
  SIDEBAR_COMPACT_DEFAULT_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_REOPEN_THRESHOLD,
} from "./sidebar";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

assertEqual(maxSidebarWidth(1280), SIDEBAR_MAX_WIDTH, "caps sidebar width at max on wide window");
assertEqual(maxSidebarWidth(860), 380, "reserves workspace width on narrow window");
assertEqual(maxSidebarWidth(500), SIDEBAR_MIN_WIDTH, "never drops max width below minimum");

assertEqual(clampSidebarWidth(180, 1280), SIDEBAR_MIN_WIDTH, "clamps below minimum");
assertEqual(clampSidebarWidth(340.6, 1280), 341, "rounds valid width");
assertEqual(clampSidebarWidth(600, 1280), SIDEBAR_MAX_WIDTH, "clamps above maximum");
assertEqual(clampSidebarWidth(440, 860), 380, "clamps to viewport reserve");

assertEqual(defaultSidebarWidth(1280), SIDEBAR_DEFAULT_WIDTH, "uses default width on wide viewport");
assertEqual(defaultSidebarWidth(1000), SIDEBAR_COMPACT_DEFAULT_WIDTH, "uses compact default on medium viewport");

assertEqual(parseStoredSidebarWidth("320"), 320, "parses valid stored width");
assertEqual(parseStoredSidebarWidth("  240.4 "), 240, "rounds stored width");
assertEqual(parseStoredSidebarWidth("120"), null, "rejects stored width below minimum");
assertEqual(parseStoredSidebarWidth("700"), null, "rejects stored width above maximum");
assertEqual(parseStoredSidebarWidth("abc"), null, "rejects non-numeric stored width");
assertEqual(parseStoredSidebarWidth(null), null, "handles missing stored width");

const normalDrag = resolveSidebarDrag(332, 1280, false);
assertEqual(normalDrag.collapsed, false, "stays expanded above collapse threshold");
assertEqual(normalDrag.width, 332, "applies dragged width");

const clampedNearCollapse = resolveSidebarDrag(SIDEBAR_COLLAPSE_THRESHOLD + 10, 1280, false);
assertEqual(clampedNearCollapse.collapsed, false, "holds expanded state above threshold");
assertEqual(clampedNearCollapse.width, SIDEBAR_MIN_WIDTH, "clamps width to minimum before collapse threshold");

const collapsedDrag = resolveSidebarDrag(SIDEBAR_COLLAPSE_THRESHOLD, 1280, false);
assertEqual(collapsedDrag.collapsed, true, "auto-collapses at collapse threshold");

const hysteresisHold = resolveSidebarDrag(SIDEBAR_REOPEN_THRESHOLD - 1, 1280, true);
assertEqual(hysteresisHold.collapsed, true, "keeps preview collapsed inside hysteresis band");

const reopenedDrag = resolveSidebarDrag(SIDEBAR_REOPEN_THRESHOLD, 1280, true);
assertEqual(reopenedDrag.collapsed, false, "reopens once pointer passes reopen threshold");
assertEqual(reopenedDrag.width, SIDEBAR_MIN_WIDTH, "reopens at minimum expanded width");

console.log("sidebar state tests passed");
