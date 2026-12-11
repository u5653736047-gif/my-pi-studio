import type { RightSidebarView } from "../models/right-sidebar";
import { rightSidebarViews } from "./right-sidebar";

/** 0 shows every view button, 1 only the active view, 2 none. */
export const viewOverflowMaxLevel = 2;

/**
 * Moves the overflow level until the center of the navigation fits. `apply`
 * shows the buttons of a level, and `overflows` reports whether the center
 * still does not fit after the last `apply`.
 */
export function resolveViewOverflow(
  level: number,
  apply: (level: number) => void,
  overflows: () => boolean,
): number {
  let current = Math.max(0, Math.min(viewOverflowMaxLevel, Math.round(level)));
  let guard = 0;
  while (current < viewOverflowMaxLevel && overflows() && guard < 4) {
    current += 1;
    apply(current);
    guard += 1;
  }
  while (current > 0 && guard < 8) {
    current -= 1;
    apply(current);
    guard += 1;
    if (overflows()) {
      current += 1;
      apply(current);
      break;
    }
  }
  return current;
}

export function visibleViews(level: number, active: RightSidebarView): RightSidebarView[] {
  if (level <= 0) return [...rightSidebarViews];
  if (level === 1) return [active];
  return [];
}
