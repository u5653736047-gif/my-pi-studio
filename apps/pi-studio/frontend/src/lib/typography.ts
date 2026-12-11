import { resolveOverflowTooltip, segmentChineseHeading } from "../state/typography";

const skipBudouxTags = new Set(["CODE", "KBD", "PRE", "SAMP", "SCRIPT", "STYLE", "SVG"]);

export function applyBudouxToHeading(element: HTMLElement): void {
  const textNodes: Text[] = [];
  collectHeadingTextNodes(element, textNodes);
  let insertedBreaks = false;

  for (const node of textNodes) {
    const value = node.nodeValue ?? "";
    const chunks = segmentChineseHeading(value);
    if (chunks.length <= 1) continue;

    const fragment = document.createDocumentFragment();
    chunks.forEach((chunk, index) => {
      if (index > 0) fragment.append(document.createElement("wbr"));
      fragment.append(document.createTextNode(chunk));
    });
    node.replaceWith(fragment);
    insertedBreaks = true;
  }

  if (insertedBreaks) {
    element.dataset.budoux = "true";
  } else {
    delete element.dataset.budoux;
  }
}

export function setHeadingText(element: HTMLElement, text: string): void {
  element.textContent = text;
  applyBudouxToHeading(element);
}

function collectHeadingTextNodes(node: Node, out: Text[]): void {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (child.nodeValue) out.push(child as Text);
      continue;
    }
    if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as Element;
      if (skipBudouxTags.has(el.tagName)) continue;
      collectHeadingTextNodes(el, out);
    }
  }
}

export function syncOverflowTooltip(element: HTMLElement): void {
  const style = getComputedStyle(element);
  if (style.textOverflow !== "ellipsis" || style.overflowX === "visible") return;
  const isTruncated = element.scrollWidth > element.clientWidth + 1;
  const decision = resolveOverflowTooltip({
    text: element.textContent ?? "",
    isTruncated,
    existingTitle: element.getAttribute("title"),
    isAutoTitle: element.dataset.autoTooltip === "true",
  });
  if (decision.action === "set") {
    element.setAttribute("title", decision.title);
    element.dataset.autoTooltip = "true";
  } else if (decision.action === "clear") {
    element.removeAttribute("title");
    delete element.dataset.autoTooltip;
  }
}

export function installOverflowTooltip(root: HTMLElement): void {
  function handleEvent(event: Event): void {
    for (const target of event.composedPath()) {
      if (!(target instanceof HTMLElement)) continue;
      if (!root.contains(target)) continue;
      syncOverflowTooltip(target);
      if (target.tagName === "BUTTON" || target.getAttribute("role") === "menuitem") {
        for (const child of target.querySelectorAll<HTMLElement>("span, strong")) {
          syncOverflowTooltip(child);
        }
      }
    }
  }

  root.addEventListener("pointerover", handleEvent, { capture: true, passive: true });
  root.addEventListener("focusin", handleEvent, { capture: true, passive: true });
}
