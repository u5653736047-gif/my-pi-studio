import "./loading.css";

import { ActionSpinMotion, type ActionSpinOptions } from "../../state/action-spin";

export type ActionSpinController = {
  /** Pass the icon to rotate and whether the action is still running. */
  setActive(active: boolean, target?: Element | null): void;
  dispose(): void;
};

export type SkeletonShape = {
  width: string;
  height: number;
  radius?: "line" | "circle" | "pill";
};

export type InlineErrorOptions = {
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
};

/** Ring segment on a faint track. 12 to 16px, one turn every 0.9s. */
export function createSpinner(options: { size?: number } = {}): HTMLSpanElement {
  const spinner = document.createElement("span");
  spinner.className = "loading-spinner";
  const size = options.size ?? 14;
  spinner.style.width = `${size}px`;
  spinner.style.height = `${size}px`;
  spinner.setAttribute("aria-hidden", "true");
  return spinner;
}

/** Placeholder shapes at real sizes. A single band crosses the whole group. */
export function createSkeleton(options: {
  shapes: readonly SkeletonShape[];
  className?: string;
}): HTMLElement {
  const root = document.createElement("div");
  root.className = options.className ? `loading-skeleton ${options.className}` : "loading-skeleton";
  root.setAttribute("aria-hidden", "true");
  for (const shape of options.shapes) {
    const item = document.createElement("span");
    const radius = shape.radius && shape.radius !== "line" ? ` ${shape.radius}` : "";
    item.className = `loading-skeleton-shape${radius}`;
    item.style.width = shape.width;
    item.style.height = `${shape.height}px`;
    root.append(item);
  }
  const band = document.createElement("span");
  band.className = "loading-skeleton-band";
  root.append(band);
  return root;
}

/** A failure that stays where it happened, with an optional Retry action. */
export function createInlineError(options: InlineErrorOptions): HTMLElement {
  const box = document.createElement("div");
  box.className = "loading-inline-error";
  box.setAttribute("role", "alert");
  const text = document.createElement("span");
  text.className = "loading-inline-error-text";
  text.textContent = options.message;
  box.append(text);
  if (options.onRetry) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "loading-inline-error-retry";
    retry.textContent = options.retryLabel ?? "重试";
    retry.addEventListener("click", () => options.onRetry?.());
    box.append(retry);
  }
  return box;
}

/** Marks a region as loading for assistive technology. */
export function setRegionBusy(element: Element, busy: boolean): void {
  if (busy) element.setAttribute("aria-busy", "true");
  else element.removeAttribute("aria-busy");
}

/**
 * Turns an icon that already means the action (sync, refresh) in whole turns.
 * It starts from rest, stays on until the action lands, and settles on the
 * next whole turn. Reduced motion leaves the icon still.
 */
export function createActionSpin(
  initialTarget: Element | null = null,
  options: ActionSpinOptions = {},
): ActionSpinController {
  const motion = new ActionSpinMotion(options);
  const reducedMotion = typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
  let target: Element | null = initialTarget;
  let active = false;
  let started = false;
  let frame: number | undefined;
  let disposed = false;

  function prefersReduced(): boolean {
    return reducedMotion?.matches === true;
  }

  function clearPaint(element: Element | null): void {
    if (!element) return;
    const style = (element as HTMLElement | SVGElement).style;
    style.transform = "";
    style.willChange = "";
  }

  function stopLoop(): void {
    if (frame === undefined) return;
    window.cancelAnimationFrame(frame);
    frame = undefined;
  }

  function finish(): void {
    stopLoop();
    started = false;
    clearPaint(target);
  }

  function tick(now: number): void {
    frame = undefined;
    if (disposed || !started) return;
    if (prefersReduced()) {
      finish();
      return;
    }
    const sample = motion.sample(now);
    if (target) {
      const style = (target as HTMLElement | SVGElement).style;
      style.transform = `rotate(${sample.angle}deg)`;
      style.willChange = sample.done && !active ? "" : "transform";
    }
    if (sample.done && !active) {
      started = false;
      clearPaint(target);
      return;
    }
    frame = window.requestAnimationFrame(tick);
  }

  function ensureLoop(): void {
    if (frame !== undefined || disposed) return;
    frame = window.requestAnimationFrame(tick);
  }

  function setActive(next: boolean, nextTarget?: Element | null): void {
    if (disposed) return;
    if (nextTarget !== undefined) target = nextTarget;
    if (prefersReduced()) {
      active = next;
      if (!next) finish();
      return;
    }
    if (next) {
      if (!active) {
        active = true;
        motion.start(performance.now());
        started = true;
      }
      ensureLoop();
      return;
    }
    if (active) {
      active = false;
      motion.requestStop(performance.now());
      ensureLoop();
      return;
    }
    if (!started) {
      clearPaint(target);
      return;
    }
    // Still settling after the action landed; keep the new icon on the same angle.
    ensureLoop();
  }

  function handleMotionChange(): void {
    if (!prefersReduced()) return;
    active = false;
    finish();
  }

  reducedMotion?.addEventListener?.("change", handleMotionChange);

  return {
    setActive,
    dispose() {
      if (disposed) return;
      disposed = true;
      active = false;
      finish();
      reducedMotion?.removeEventListener?.("change", handleMotionChange);
    },
  };
}
