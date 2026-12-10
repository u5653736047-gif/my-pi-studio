import { isPointerNearRightEdge } from "../state/scrollbar";

export function installScrollbarProximity(root: HTMLElement): void {
  let visibleElements = new Set<HTMLElement>();

  function clear(): void {
    for (const element of visibleElements) {
      element.classList.remove("app-scrollbar-vertical", "app-scrollbar-horizontal");
    }
    visibleElements.clear();
  }

  function update(event: PointerEvent): void {
    if (event.pointerType === "touch" || event.buttons !== 0) return;
    const nextElements = new Set<HTMLElement>();
    for (const target of event.composedPath()) {
      if (!(target instanceof HTMLElement)) continue;
      if (!root.contains(target)) continue;

      const style = getComputedStyle(target);
      if (style.scrollbarWidth === "none") continue;
      const rect = target.getBoundingClientRect();
      const vertical = /^(auto|scroll)$/.test(style.overflowY)
        && target.scrollHeight > target.clientHeight
        && isPointerNearRightEdge(event.clientX, rect.right);
      const horizontal = /^(auto|scroll)$/.test(style.overflowX)
        && target.scrollWidth > target.clientWidth
        && isPointerNearRightEdge(event.clientY, rect.bottom);
      target.classList.toggle("app-scrollbar-vertical", vertical);
      target.classList.toggle("app-scrollbar-horizontal", horizontal);
      if (vertical || horizontal) nextElements.add(target);
    }
    for (const element of visibleElements) {
      if (!nextElements.has(element)) {
        element.classList.remove("app-scrollbar-vertical", "app-scrollbar-horizontal");
      }
    }
    visibleElements = nextElements;
  }

  root.addEventListener("pointermove", update, { capture: true, passive: true });
  root.addEventListener("pointerup", update, { capture: true, passive: true });
  root.addEventListener("pointerleave", (event) => {
    if (event.buttons === 0) clear();
  });
  window.addEventListener("blur", clear);
}
