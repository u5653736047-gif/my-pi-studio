/** 延迟显示与最短可见时间控制器，统一加载态的 300ms 延迟和 500ms 最短显示。 */

export const loadingDelayMs = 300;
export const loadingMinVisibleMs = 500;

export type DelayedFlagClock = {
  now(): number;
  schedule(callback: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
};

export type DelayedFlagOptions = {
  delayMs?: number;
  minVisibleMs?: number;
  clock?: DelayedFlagClock;
};

export type DelayedFlagListener = (visible: boolean) => void;

export type DelayedFlag = {
  readonly active: boolean;
  readonly visible: boolean;
  set(active: boolean): void;
  subscribe(listener: DelayedFlagListener): () => void;
  dispose(): void;
};

const defaultClock: DelayedFlagClock = {
  now: () => Date.now(),
  schedule: (callback, ms) => setTimeout(callback, ms),
  cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createDelayedFlag(options: DelayedFlagOptions = {}): DelayedFlag {
  const clock = options.clock ?? defaultClock;
  const delayMs = Math.max(0, options.delayMs ?? loadingDelayMs);
  const minVisibleMs = Math.max(0, options.minVisibleMs ?? loadingMinVisibleMs);
  const listeners = new Set<DelayedFlagListener>();
  let active = false;
  let visible = false;
  let showHandle: unknown = null;
  let hideHandle: unknown = null;
  let shownAt = 0;

  function notify(next: boolean): void {
    for (const listener of listeners) listener(next);
  }

  function show(): void {
    visible = true;
    shownAt = clock.now();
    notify(true);
  }

  function hide(): void {
    visible = false;
    shownAt = 0;
    notify(false);
  }

  function clearShow(): void {
    if (showHandle === null) return;
    clock.cancel(showHandle);
    showHandle = null;
  }

  function clearHide(): void {
    if (hideHandle === null) return;
    clock.cancel(hideHandle);
    hideHandle = null;
  }

  function set(next: boolean): void {
    if (next === active) return;
    active = next;
    if (active) {
      clearHide();
      if (visible || showHandle !== null) return;
      if (delayMs === 0) {
        show();
        return;
      }
      showHandle = clock.schedule(() => {
        showHandle = null;
        if (!active) return;
        show();
      }, delayMs);
      return;
    }
    clearShow();
    if (!visible) return;
    const remaining = minVisibleMs - (clock.now() - shownAt);
    if (remaining <= 0) {
      hide();
      return;
    }
    if (hideHandle !== null) return;
    hideHandle = clock.schedule(() => {
      hideHandle = null;
      if (active) return;
      hide();
    }, remaining);
  }

  return {
    get active() {
      return active;
    },
    get visible() {
      return visible;
    },
    set,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      clearShow();
      clearHide();
      listeners.clear();
    },
  };
}
