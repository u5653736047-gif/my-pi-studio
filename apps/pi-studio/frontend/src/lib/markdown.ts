import { marked } from "marked";
import { joinNonBreakingPairs } from "../state/typography";
import { applyBudouxToHeading } from "./typography";

export type MarkdownOptions = {
  /** Class of the element the markdown is rendered into. */
  className: string;
  /** Whether every code block gets a copy button. */
  copyButtons?: boolean;
};

const allowedElements = new Set([
  "a",
  "blockquote",
  "br",
  "code",
  "del",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "hr",
  "li",
  "ol",
  "p",
  "pre",
  "strong",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
]);

const droppedElements = new Set([
  "button",
  "embed",
  "form",
  "iframe",
  "input",
  "math",
  "object",
  "script",
  "select",
  "style",
  "svg",
  "textarea",
]);

export function renderMarkdown(markdown: string, options: MarkdownOptions): HTMLElement {
  const container = document.createElement("div");
  container.className = options.className;
  if (!markdown.trim()) return container;

  let html = "";
  try {
    html = marked.parse(markdown, { async: false, breaks: true, gfm: true }) as string;
  } catch {
    container.textContent = markdown;
    return container;
  }

  const template = document.createElement("template");
  template.innerHTML = html;
  for (const child of template.content.childNodes) {
    const clean = sanitizeNode(child);
    if (clean) container.append(clean);
  }
  for (const heading of container.querySelectorAll<HTMLElement>("h1, h2, h3")) {
    applyBudouxToHeading(heading);
  }
  if (options.copyButtons) addCodeCopyButtons(container);
  return container;
}

function sanitizeNode(node: Node, inCode = false): Node | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = node.nodeValue ?? "";
    return document.createTextNode(inCode ? raw : joinNonBreakingPairs(raw));
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null;

  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (droppedElements.has(tag)) return null;

  if (!allowedElements.has(tag)) {
    const fragment = document.createDocumentFragment();
    for (const child of element.childNodes) {
      const clean = sanitizeNode(child, inCode);
      if (clean) fragment.append(clean);
    }
    return fragment;
  }

  const clean = document.createElement(tag);
  if (tag === "a") {
    const href = safeHref(element.getAttribute("href") ?? "");
    if (href) {
      clean.setAttribute("href", href);
      clean.setAttribute("target", "_blank");
      clean.setAttribute("rel", "noopener noreferrer");
    }
  }
  const childInCode = inCode || tag === "code" || tag === "pre";
  for (const child of element.childNodes) {
    const cleanChild = sanitizeNode(child, childInCode);
    if (cleanChild) clean.append(cleanChild);
  }
  return clean;
}

function safeHref(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("#")) return trimmed;
  try {
    const url = new URL(trimmed, window.location.href);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") {
      return trimmed;
    }
  } catch {}
  return "";
}

function addCodeCopyButtons(container: HTMLElement): void {
  for (const pre of [...container.querySelectorAll("pre")]) {
    const wrapper = document.createElement("div");
    wrapper.className = "conversation-view-code-block";
    pre.parentNode?.insertBefore(wrapper, pre);
    wrapper.append(pre);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "conversation-view-copy-button";
    button.textContent = "复制";
    button.setAttribute("aria-label", "复制代码");
    button.addEventListener("click", () => {
      void copyText(pre.textContent ?? "").then(() => {
        button.textContent = "已复制";
        window.setTimeout(() => {
          button.textContent = "复制";
        }, 1200);
      });
    });
    wrapper.append(button);
  }
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {}
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}
