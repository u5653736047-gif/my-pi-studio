const focusableSelector = [
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "a[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export type FocusTrapRelease = () => void;

export function trapFocus(container: HTMLElement): FocusTrapRelease {
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  function focusableItems(): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>(focusableSelector)]
      .filter((item) => item.getClientRects().length > 0);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== "Tab") return;
    const items = focusableItems();
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !container.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !container.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  container.addEventListener("keydown", onKeydown);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    container.removeEventListener("keydown", onKeydown);
    if (previous?.isConnected) previous.focus();
  };
}
