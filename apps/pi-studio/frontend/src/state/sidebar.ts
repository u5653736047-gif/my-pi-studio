export const sidebarWidthStorageKey = "pi-studio.sidebar-width";

export const SIDEBAR_DEFAULT_WIDTH = 288;
export const SIDEBAR_COMPACT_DEFAULT_WIDTH = 262;
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 480;
export const SIDEBAR_COLLAPSE_THRESHOLD = 140;
export const SIDEBAR_REOPEN_THRESHOLD = 168;
export const SIDEBAR_MIN_WORKSPACE_RESERVE = 480;

export type SidebarDragOutcome = {
  collapsed: boolean;
  width: number;
};

export function maxSidebarWidth(viewportWidth: number): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return SIDEBAR_MAX_WIDTH;
  }
  const available = Math.floor(viewportWidth - SIDEBAR_MIN_WORKSPACE_RESERVE);
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, available));
}

export function clampSidebarWidth(width: number, viewportWidth: number): number {
  const rounded = Math.round(width);
  const max = maxSidebarWidth(viewportWidth);
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(max, rounded));
}

export function defaultSidebarWidth(viewportWidth: number): number {
  const base = viewportWidth > 0 && viewportWidth <= 1180
    ? SIDEBAR_COMPACT_DEFAULT_WIDTH
    : SIDEBAR_DEFAULT_WIDTH;
  return clampSidebarWidth(base, viewportWidth);
}

export function parseStoredSidebarWidth(raw: string | null): number | null {
  if (!raw) return null;
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value < SIDEBAR_MIN_WIDTH || value > SIDEBAR_MAX_WIDTH) {
    return null;
  }
  return Math.round(value);
}

export function resolveSidebarDrag(
  rawWidth: number,
  viewportWidth: number,
  previewCollapsed: boolean,
): SidebarDragOutcome {
  if (!previewCollapsed) {
    if (rawWidth <= SIDEBAR_COLLAPSE_THRESHOLD) {
      return { collapsed: true, width: SIDEBAR_MIN_WIDTH };
    }
    return { collapsed: false, width: clampSidebarWidth(rawWidth, viewportWidth) };
  }
  if (rawWidth >= SIDEBAR_REOPEN_THRESHOLD) {
    return { collapsed: false, width: clampSidebarWidth(rawWidth, viewportWidth) };
  }
  return { collapsed: true, width: SIDEBAR_MIN_WIDTH };
}
