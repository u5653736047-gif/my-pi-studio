import { createIcon as createKubaiIcon, type KubaiIconData } from "kubai-icons";
import arrowDown from "kubai-icons/line/icons/arrow-down";
import arrowLeft from "kubai-icons/line/icons/arrow-left";
import arrowRight from "kubai-icons/line/icons/arrow-right";
import arrowUp from "kubai-icons/line/icons/arrow-up";
import externalLink from "kubai-icons/line/icons/external-link";
import eye from "kubai-icons/line/icons/eye";
import fileCode from "kubai-icons/line/icons/file-code";
import fileSearch from "kubai-icons/line/icons/file-search";
import gitBranch from "kubai-icons/line/icons/git-branch";
import globe from "kubai-icons/line/icons/globe";
import home from "kubai-icons/line/icons/home";
import lock from "kubai-icons/line/icons/lock";
import maximize from "kubai-icons/line/icons/maximize";
import minimize from "kubai-icons/line/icons/minimize";
import paperclip from "kubai-icons/line/icons/paperclip";
import rotateCw from "kubai-icons/line/icons/rotate-cw";
import bot from "kubai-icons/line/icons/bot";
import check from "kubai-icons/line/icons/check";
import chevronDown from "kubai-icons/line/icons/chevron-down";
import chevronLeft from "kubai-icons/line/icons/chevron-left";
import chevronRight from "kubai-icons/line/icons/chevron-right";
import code from "kubai-icons/line/icons/code";
import cpu from "kubai-icons/line/icons/cpu";
import file from "kubai-icons/line/icons/file";
import fileDiff from "kubai-icons/line/icons/file-diff";
import filePlus from "kubai-icons/line/icons/file-plus";
import fileText from "kubai-icons/line/icons/file-text";
import folder from "kubai-icons/line/icons/folder";
import folderOpen from "kubai-icons/line/icons/folder-open";
import folderSearch from "kubai-icons/line/icons/folder-search";
import gitFork from "kubai-icons/line/icons/git-fork";
import listTree from "kubai-icons/line/icons/list-tree";
import messageSquareText from "kubai-icons/line/icons/message-square-text";
import moon from "kubai-icons/line/icons/moon";
import moreHorizontal from "kubai-icons/line/icons/more-horizontal";
import palette from "kubai-icons/line/icons/palette";
import pencil from "kubai-icons/line/icons/pencil";
import panelLeftClose from "kubai-icons/line/icons/panel-left-close";
import panelLeftOpen from "kubai-icons/line/icons/panel-left-open";
import plus from "kubai-icons/line/icons/plus";
import search from "kubai-icons/line/icons/search";
import settings from "kubai-icons/line/icons/settings";
import sparkles from "kubai-icons/line/icons/sparkles";
import squareTerminal from "kubai-icons/line/icons/square-terminal";
import sun from "kubai-icons/line/icons/sun";
import sync from "kubai-icons/line/icons/sync";
import terminal from "kubai-icons/line/icons/terminal";
import textSearch from "kubai-icons/line/icons/text-search";
import trash from "kubai-icons/line/icons/trash";
import wrapText from "kubai-icons/line/icons/wrap-text";
import x from "kubai-icons/line/icons/x";

// Kubai's own wrench has a nearly closed head. The part below uses the
// hollow-jaw geometry of Lucide's wrench (ISC licensed, see
// THIRD_PARTY_NOTICES.md) so the tool icon reads clearly at small sizes. The
// rotation motion is the one Kubai ships for its wrench. It is a transform
// around the jaw centre, so it does not depend on the path geometry.
const wrench: KubaiIconData = {
  name: "wrench",
  markup: "",
  viewBox: "0 0 24 24",
  style: "line",
  tap: false,
  line: {
    w: {
      "2": {
        o: [
          {
            d: "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z",
            k: "line",
            key: "body",
            part: "#0",
          },
        ],
        f: [],
        x: [],
        a: [],
      },
    },
    fx: { t: "keys", on: "all", o: [15.5, 8.5], r: [11, -3], ms: 380 },
  },
};

const icons = {
  "arrow-down": arrowDown,
  "arrow-left": arrowLeft,
  "arrow-right": arrowRight,
  "arrow-up": arrowUp,
  bot,
  check,
  "chevron-down": chevronDown,
  "chevron-left": chevronLeft,
  "chevron-right": chevronRight,
  code,
  cpu,
  "external-link": externalLink,
  eye,
  file,
  "file-code": fileCode,
  "file-diff": fileDiff,
  "file-plus": filePlus,
  "file-search": fileSearch,
  "file-text": fileText,
  folder,
  "folder-open": folderOpen,
  "folder-search": folderSearch,
  "git-branch": gitBranch,
  "git-fork": gitFork,
  globe,
  home,
  "list-tree": listTree,
  lock,
  maximize,
  "message-square-text": messageSquareText,
  minimize,
  moon,
  "more-horizontal": moreHorizontal,
  palette,
  paperclip,
  pencil,
  "panel-left-close": panelLeftClose,
  "panel-left-open": panelLeftOpen,
  plus,
  "rotate-cw": rotateCw,
  search,
  settings,
  sparkles,
  "square-terminal": squareTerminal,
  sun,
  sync,
  terminal,
  "text-search": textSearch,
  trash,
  "wrap-text": wrapText,
  wrench,
  x,
} as const;

export type IconName = keyof typeof icons;

const toolIconNames: Readonly<Record<string, IconName>> = {
  read: "file-text",
  edit: "file-diff",
  write: "file-plus",
  bash: "terminal",
  powershell: "square-terminal",
  grep: "text-search",
  find: "folder-search",
  ls: "list-tree",
  codemode: "code",
  tool_search: "search",
};

export const agentPresetIconName: IconName = "bot";

export function createIcon(name: IconName): SVGSVGElement {
  // The explicit width forces kubai to render from the line data instead of
  // the pre-rendered markup, which the custom wrench does not carry. Width 2
  // is the line style's regular width, so the output is identical.
  return createKubaiIcon(icons[name], { strokeWidth: 2, trigger: "parent" });
}

/**
 * 录音机和录像机上的停止符号。图标库只提供空心的方框，
 * 这里直接画实心圆角方块，和发送按钮共用按钮外观。
 */
export function createStopIcon(): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const square = document.createElementNS(namespace, "rect");
  square.setAttribute("x", "5.5");
  square.setAttribute("y", "5.5");
  square.setAttribute("width", "13");
  square.setAttribute("height", "13");
  square.setAttribute("rx", "3.2");
  square.setAttribute("fill", "currentColor");
  svg.append(square);
  return svg;
}

export function iconNameForTool(toolName: string): IconName {
  return toolIconNames[toolName] ?? "wrench";
}

export function createToolIcon(toolName: string): SVGSVGElement {
  return createIcon(iconNameForTool(toolName));
}

export function createAgentPresetIcon(): SVGSVGElement {
  return createIcon(agentPresetIconName);
}
