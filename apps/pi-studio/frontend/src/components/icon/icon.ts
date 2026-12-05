import check from "kubai-icons-static/svg-line/check.svg?raw";
import chevronDown from "kubai-icons-static/svg-line/chevron-down.svg?raw";
import chevronLeft from "kubai-icons-static/svg-line/chevron-left.svg?raw";
import chevronRight from "kubai-icons-static/svg-line/chevron-right.svg?raw";
import folder from "kubai-icons-static/svg-line/folder.svg?raw";
import messageSquareText from "kubai-icons-static/svg-line/message-square-text.svg?raw";
import panelLeftClose from "kubai-icons-static/svg-line/panel-left-close.svg?raw";
import plus from "kubai-icons-static/svg-line/plus.svg?raw";
import search from "kubai-icons-static/svg-line/search.svg?raw";
import settings from "kubai-icons-static/svg-line/settings.svg?raw";
import sparkles from "kubai-icons-static/svg-line/sparkles.svg?raw";
import x from "kubai-icons-static/svg-line/x.svg?raw";

// Kubai's own wrench has a nearly closed head. This path uses the hollow-jaw
// geometry of Lucide's wrench (ISC licensed, see THIRD_PARTY_NOTICES.md) so the
// tool icon reads clearly at small sizes, drawn with the same stroke
// attributes as the Kubai line set.
const wrench = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const iconMarkup = {
  check,
  "chevron-down": chevronDown,
  "chevron-left": chevronLeft,
  "chevron-right": chevronRight,
  folder,
  "message-square-text": messageSquareText,
  "panel-left-close": panelLeftClose,
  plus,
  search,
  settings,
  sparkles,
  wrench,
  x,
} as const;

export type IconName = keyof typeof iconMarkup;

const parsed = new Map<IconName, SVGSVGElement>();

function template(name: IconName): SVGSVGElement {
  const cached = parsed.get(name);
  if (cached) return cached;
  const host = document.createElement("template");
  host.innerHTML = iconMarkup[name].trim();
  const svg = host.content.firstElementChild;
  if (!(svg instanceof SVGSVGElement)) throw new Error(`invalid icon markup: ${name}`);
  svg.setAttribute("aria-hidden", "true");
  parsed.set(name, svg);
  return svg;
}

export function createIcon(name: IconName): SVGSVGElement {
  return template(name).cloneNode(true) as SVGSVGElement;
}
