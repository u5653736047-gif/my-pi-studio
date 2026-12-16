import "./right-sidebar-files.css";

import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import {
  Compartment,
  EditorState,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";

import { errorText } from "../../lib/errors";
import { renderMarkdown } from "../../lib/markdown";
import type { WorkspaceFileContent } from "../../models/right-sidebar";
import { detectCodeLanguage, highlightCodeLines } from "../../state/code-highlight";
import {
  annotationQuotePreview,
  annotationRefLabel,
  rangeLines,
  resolveAnnotationAnchor,
  type FileAnnotation,
} from "../../state/file-annotations";
import { detectLineEnding, toDiskText, toDocumentText, type LineEnding } from "../../state/file-edit";
import { buildFileTree, flattenFiles, type FileTreeNode, type FlatFile } from "../../state/file-tree";
import { imageDataUrl, isSvgPath, svgDataUrl } from "../../state/image-view";
import { gitChangeLetters, isAbsoluteFileKey, workspaceFileIcon } from "../../state/right-sidebar";
import type { FileContentState, RightSidebarState } from "../../state/right-sidebar-store";
import { createFileImageView, type FileImageView } from "../file-image-view/file-image-view";
import { createIcon, type IconName } from "../icon/icon";
import { createActionSpin } from "../loading/loading";
import { createEmptyState, createIconButton, createStatusBadge } from "../right-sidebar/right-sidebar-parts";

/** A selection the user wants to send to the session. Offsets index the
 * editor text, which uses "\n" line breaks. */
export type FileSelection = {
  path: string;
  from: number;
  to: number;
  text: string;
  unsaved: boolean;
  /** What the user wrote about this selection. */
  note?: string;
};

export type RightSidebarFilesCallbacks = {
  onOpenFile(path: string): void;
  onAttachFile(path: string): void;
  onFileQuery(query: string): void;
  onToggleFolder(path: string): void;
  /** Reloads the workspace tree from disk. */
  onRefreshTree(): void;
  onReloadFile(path: string): void;
  /** Reloads from disk and drops the unsaved buffer. */
  onDiscardFile(path: string): void;
  onTogglePreview(path: string): void;
  onToggleLock(path: string): void;
  onDirtyChange(path: string, dirty: boolean): void;
  /** Resolves to true when the file was written, false on a conflict. */
  onSaveFile(path: string, text: string, overwrite: boolean): Promise<boolean>;
  /** False when the composer refused the reference. */
  onQuoteSelection(selection: FileSelection): boolean;
  resolvePath(relative: string): string;
  /** Opens a workspace page in the browser panel. */
  onOpenInBrowser(path: string): void;
};

export type RightSidebarFilesView = {
  element: HTMLElement;
  render(state: RightSidebarState): void;
};

const maxSearchResults = 200;

/** HTML files can open in the browser panel, which renders them. */
function isHtmlPath(path: string): boolean {
  return /\.(html|htm)$/i.test(path);
}

/** Markdown files can show a rendered preview next to the source. */
function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

/** What a picture tab renders: a source, or a note when there is no picture. */
type ImageMount = { src: string } | { message: string };

/** Raster pictures arrive as base64. SVG files are drawn from their text, and
 * only while the tab does not show the source. */
function imageMountFor(path: string, file: WorkspaceFileContent, preview: string[]): ImageMount | null {
  if (file.image) {
    return file.image.data ? { src: imageDataUrl(file.image) } : { message: "图片过大，无法预览。" };
  }
  if (file.binary || file.truncated || file.text.length === 0) return null;
  if (!isSvgPath(path) || preview.includes(path)) return null;
  return { src: svgDataUrl(file.text) };
}

/** The toggle offers what the tab does not show now. A markdown preview entry
 * means rendered text, an SVG preview entry means the source. */
function previewToggle(path: string, previewOn: boolean): { icon: IconName; label: string } {
  const svg = isSvgPath(path);
  if (previewOn === svg) return { icon: "eye", label: svg ? "预览图片" : "预览" };
  return { icon: "code", label: "查看源码" };
}

/** Reuses the token colors of the read-only code view. */
const fileHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], class: "code-token-keyword" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], class: "code-token-string" },
  { tag: [tags.number, tags.bool, tags.null], class: "code-token-number" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], class: "code-token-comment" },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.className, tags.labelName],
    class: "code-token-title",
  },
  { tag: [tags.typeName, tags.namespace], class: "code-token-type" },
  { tag: [tags.standard(tags.name), tags.atom], class: "code-token-built_in" },
  { tag: [tags.propertyName], class: "code-token-attr" },
  { tag: [tags.attributeName, tags.attributeValue], class: "code-token-attribute" },
  { tag: [tags.variableName, tags.self], class: "code-token-variable" },
  { tag: [tags.meta, tags.processingInstruction], class: "code-token-meta" },
  { tag: [tags.tagName], class: "code-token-name" },
  { tag: [tags.literal], class: "code-token-literal" },
  { tag: [tags.heading], class: "code-token-section" },
  { tag: [tags.list], class: "code-token-bullet" },
]);

function languageExtension(path: string): Extension {
  const name = path.toLowerCase();
  if (/\.(ts|tsx|mts|cts)$/.test(name)) return javascript({ typescript: true, jsx: name.endsWith("x") });
  if (/\.(js|jsx|mjs|cjs)$/.test(name)) return javascript({ jsx: name.endsWith("x") });
  if (/\.json$/.test(name)) return json();
  if (/\.(md|markdown)$/.test(name)) return markdown();
  if (/\.py$/.test(name)) return python();
  if (/\.go$/.test(name)) return go();
  if (/\.(css|scss)$/.test(name)) return css();
  if (/\.(html|htm|xml|vue|svelte)$/.test(name)) return html();
  return [];
}

/** Names the status bar shows for the languages the code view detects. */
const languageNames: Readonly<Record<string, string>> = {
  typescript: "TypeScript",
  javascript: "JavaScript",
  json: "JSON",
  markdown: "Markdown",
  python: "Python",
  go: "Go",
  css: "CSS",
  scss: "SCSS",
  xml: "HTML",
  yaml: "YAML",
  toml: "TOML",
  bash: "Bash",
  powershell: "PowerShell",
  dos: "Batch",
  sql: "SQL",
  rust: "Rust",
};

function languageLabel(path: string): string {
  const language = detectCodeLanguage(path);
  return languageNames[language] ?? (language === "plaintext" ? "纯文本" : language);
}

/** Lines that carry a note, as 1-based line numbers. */
const setAnnotatedLines = StateEffect.define<number[]>();

const annotatedLine = Decoration.line({ class: "right-sidebar-files-annotated-line" });

const annotatedLinesField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setAnnotatedLines)) continue;
      const doc = transaction.state.doc;
      const builder = new RangeSetBuilder<Decoration>();
      const seen = new Set<number>();
      for (const line of sortedLines(effect.value, doc)) {
        if (seen.has(line)) continue;
        seen.add(line);
        const at = doc.line(line).from;
        builder.add(at, at, annotatedLine);
      }
      next = builder.finish();
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** The dot a note puts next to its line number. */
class AnnotationDotMarker extends GutterMarker {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const dot = document.createElement("span");
    dot.className = "right-sidebar-files-annotation-dot";
    return dot;
  }
}

const annotationDot = new AnnotationDotMarker();

const setAnnotationDots = StateEffect.define<number[]>();

const annotationDotsField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setAnnotationDots)) continue;
      const doc = transaction.state.doc;
      const builder = new RangeSetBuilder<GutterMarker>();
      const seen = new Set<number>();
      for (const line of sortedLines(effect.value, doc)) {
        if (seen.has(line)) continue;
        seen.add(line);
        const at = doc.line(line).from;
        builder.add(at, at, annotationDot);
      }
      next = builder.finish();
    }
    return next;
  },
});

const annotationGutter = gutter({
  class: "right-sidebar-files-annotation-gutter",
  markers: (view) => view.state.field(annotationDotsField),
});

/** Line numbers that exist in the document, ascending and without repeats. */
function sortedLines(lines: readonly number[], doc: Text): number[] {
  const kept = lines.filter((line) => Number.isInteger(line) && line >= 1 && line <= doc.lines);
  return [...new Set(kept)].sort((a, b) => a - b);
}

/** The parts of one file that show its notes. */
type AnnotationUi = {
  pill: HTMLButtonElement;
  input: HTMLElement;
  range: HTMLElement;
  text: HTMLTextAreaElement;
  cancel: HTMLButtonElement;
  add: HTMLButtonElement;
  list: HTMLElement;
  listBody: HTMLElement;
  listCount: HTMLElement;
  clear: HTMLButtonElement;
  footHint: HTMLElement;
};

function createAnnotationUi(): AnnotationUi {
  const pill = document.createElement("button");
  pill.type = "button";
  pill.className = "right-sidebar-files-annotation-pill";
  pill.tabIndex = -1;
  const pillText = document.createElement("span");
  pillText.textContent = "添加注释";
  pill.append(createIcon("message-square-text"), pillText);

  const input = document.createElement("div");
  input.className = "right-sidebar-files-annotation-input";
  input.hidden = true;
  const head = document.createElement("div");
  head.className = "right-sidebar-files-annotation-input-head";
  const range = document.createElement("span");
  head.append(createIcon("message-square-text"), range);
  const text = document.createElement("textarea");
  text.className = "right-sidebar-files-annotation-input-text";
  text.rows = 3;
  text.placeholder = "写下要对这段代码说的话…";
  const foot = document.createElement("div");
  foot.className = "right-sidebar-files-annotation-input-foot";
  const hint = document.createElement("span");
  hint.className = "right-sidebar-files-annotation-input-hint";
  hint.textContent = "会连同路径与行号加入会话";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "right-sidebar-files-annotation-button";
  cancel.textContent = "取消";
  const add = document.createElement("button");
  add.type = "button";
  add.className = "right-sidebar-files-annotation-button primary";
  add.textContent = "添加";
  foot.append(hint, cancel, add);
  input.append(head, text, foot);

  const list = document.createElement("div");
  list.className = "right-sidebar-files-annotations";
  list.hidden = true;
  const listHead = document.createElement("div");
  listHead.className = "right-sidebar-files-annotations-head";
  const title = document.createElement("span");
  title.textContent = "会话注释";
  const listCount = document.createElement("span");
  listCount.className = "right-sidebar-files-annotations-count";
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "right-sidebar-files-annotations-clear";
  clear.textContent = "全部清除";
  listHead.append(createIcon("message-square-text"), title, listCount, clear);
  const listBody = document.createElement("div");
  listBody.className = "right-sidebar-files-annotations-body app-scrollbar-vertical";
  const listFoot = document.createElement("div");
  listFoot.className = "right-sidebar-files-annotations-foot";
  const footHint = document.createElement("span");
  listFoot.append(footHint);
  list.append(listHead, listBody, listFoot);

  return { pill, input, range, text, cancel, add, list, listBody, listCount, clear, footHint };
}

function createNote(text: string): HTMLElement {
  const note = document.createElement("div");
  note.className = "right-sidebar-files-note";
  note.textContent = text;
  return note;
}

function createScroll(...children: HTMLElement[]): HTMLElement {
  const scroll = document.createElement("div");
  scroll.className = "right-sidebar-scroll app-scrollbar-vertical";
  scroll.append(...children);
  return scroll;
}

function createRow(depth: number): HTMLButtonElement {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "right-sidebar-files-row";
  row.style.setProperty("--depth", String(depth));
  return row;
}

function createRowIcon(icon: IconName): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "right-sidebar-files-icon";
  wrap.setAttribute("aria-hidden", "true");
  wrap.append(createIcon(icon));
  return wrap;
}

function createName(text: string): HTMLElement {
  const name = document.createElement("span");
  name.className = "right-sidebar-files-name";
  name.textContent = text;
  return name;
}

/** One open file with its editor. The instance outlives renders so the
 * buffer and the caret survive a state change. */
type FileEditor = {
  path: string;
  wrapper: HTMLElement;
  header: HTMLElement;
  status: HTMLElement;
  statusbar: HTMLElement;
  host: HTMLElement;
  previewHost: HTMLElement;
  view: EditorView;
  editable: Compartment;
  editableValue: boolean;
  /** Wraps long lines while on. Local to the tab, not persisted. */
  wrap: Compartment;
  wrapOn: boolean;
  savedText: string;
  lineEnding: LineEnding;
  conflict: boolean;
  error: string;
  hasSelection: boolean;
  reportedDirty: boolean;
  headerKey: string;
  /** Notes the user wrote in this file, in the order they were added. */
  annotations: FileAnnotation[];
  annotationUi: AnnotationUi;
  annotationGutter: Compartment;
  gutterOn: boolean;
  annotationInputOpen: boolean;
  /** True while the pill stays hidden until the selection changes again. */
  annotationDismissed: boolean;
  /** A message that replaces the list hint until the list changes. */
  annotationNotice: string;
  annotationSyncQueued: boolean;
  destroyed: boolean;
};

/** One picture tab. Its viewer outlives renders, so a zoom or a pan survives a
 * git refresh or a tab switch. */
type ImageFile = {
  path: string;
  wrapper: HTMLElement;
  header: HTMLElement;
  message: HTMLElement;
  view: FileImageView | null;
  source: string;
  headerKey: string;
};

export function createRightSidebarFiles(callbacks: RightSidebarFilesCallbacks): RightSidebarFilesView {
  const element = document.createElement("div");
  element.className = "right-sidebar-view";
  element.setAttribute("aria-label", "文件");
  element.hidden = true;

  const toolbar = document.createElement("div");
  toolbar.className = "right-sidebar-toolbar";
  const searchBox = document.createElement("label");
  searchBox.className = "search-box";
  const searchIcon = document.createElement("span");
  searchIcon.className = "search-icon";
  searchIcon.setAttribute("aria-hidden", "true");
  searchIcon.append(createIcon("search"));
  const input = document.createElement("input");
  input.id = "right-sidebar-file-search";
  input.type = "search";
  input.placeholder = "搜索文件";
  input.setAttribute("aria-label", "搜索文件");
  input.autocomplete = "off";
  input.spellcheck = false;
  searchBox.append(searchIcon, input);
  const refreshNote = document.createElement("span");
  refreshNote.className = "right-sidebar-files-refresh-note";
  let loadingFiles = false;
  const refreshSpin = createActionSpin();
  const refreshButton = createIconButton("rotate-cw", "刷新目录树", () => {
    if (!loadingFiles) callbacks.onRefreshTree();
  });
  refreshButton.classList.add("right-sidebar-files-refresh");
  toolbar.append(searchBox, refreshNote, refreshButton);

  const body = document.createElement("div");
  body.className = "right-sidebar-files-body";
  element.append(toolbar, body);

  input.addEventListener("input", () => callbacks.onFileQuery(input.value));

  /** Local wall clock, zero padded, for the refresh note. */
  function clockTime(): string {
    const now = new Date();
    const pad = (value: number): string => String(value).padStart(2, "0");
    return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  }

  let lastFiles: RightSidebarState["files"] | null = null;
  let wasLoadingFiles = false;
  let lastStatus: RightSidebarState["git"]["status"] | null = null;
  let lastProjectPath: string | null = null;
  let lastActiveFile: string | null = null;
  let mounted: HTMLElement | null = null;

  let treeSource: string[] | null = null;
  let tree: FileTreeNode[] = [];
  let flat: FlatFile[] = [];

  const editors = new Map<string, FileEditor>();
  const imageFiles = new Map<string, ImageFile>();

  // A press outside the editor drops the pill and closes the note card.
  document.addEventListener("pointerdown", (event) => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    for (const editor of editors.values()) {
      if (editor.host.contains(target)) continue;
      editor.annotationDismissed = true;
      closeAnnotationInput(editor);
      hideAnnotationPill(editor);
    }
  });

  function treeFor(paths: string[]): FileTreeNode[] {
    if (treeSource !== paths) {
      treeSource = paths;
      tree = buildFileTree(paths);
      flat = [];
    }
    return tree;
  }

  function flatFor(nodes: FileTreeNode[]): FlatFile[] {
    if (flat.length === 0) flat = flattenFiles(nodes);
    return flat;
  }

  function createFolderRow(node: FileTreeNode, depth: number, open: boolean): HTMLButtonElement {
    const row = createRow(depth);
    row.classList.add("right-sidebar-files-folder");
    row.title = node.path;
    row.setAttribute("aria-expanded", String(open));
    row.addEventListener("click", () => callbacks.onToggleFolder(node.path));

    const chevron = document.createElement("span");
    chevron.className = "right-sidebar-files-chevron";
    chevron.setAttribute("aria-hidden", "true");
    chevron.append(createIcon("chevron-right"));

    row.append(chevron, createRowIcon(open ? "folder-open" : "folder"), createName(node.name));
    return row;
  }

  function createFileRow(file: FlatFile, depth: number, letter: string, active: boolean): HTMLButtonElement {
    const row = createRow(depth);
    row.title = file.path;
    if (active) row.classList.add("active");
    row.addEventListener("click", () => callbacks.onOpenFile(file.path));

    const dir = document.createElement("span");
    dir.className = "right-sidebar-files-dir";
    dir.textContent = file.dir;

    row.append(createRowIcon(workspaceFileIcon(file.name)), createName(file.name), dir);
    const badge = createStatusBadge(letter);
    if (badge) row.append(badge);
    return row;
  }

  function appendTree(
    nodes: FileTreeNode[],
    depth: number,
    openFolders: Set<string>,
    letters: Map<string, string>,
    activeFile: string | null,
    container: HTMLElement,
  ): void {
    for (const node of nodes) {
      if (node.type === "folder") {
        const open = openFolders.has(node.path);
        container.append(createFolderRow(node, depth, open));
        if (open) appendTree(node.children, depth + 1, openFolders, letters, activeFile, container);
        continue;
      }
      container.append(
        createFileRow(
          { name: node.name, path: node.path, dir: "" },
          depth,
          letters.get(node.path) ?? "",
          node.path === activeFile,
        ),
      );
    }
  }

  function buildTree(state: RightSidebarState): HTMLElement {
    const files = state.files;
    if (!state.projectPath) {
      return createScroll(createEmptyState("folder", "还没有工作区", "选择工作区后，这里会显示工作区文件。"));
    }
    if (files.error && !files.loaded) {
      return createScroll(createEmptyState("file-search", "读取文件列表失败", files.error));
    }
    if (!files.loaded) {
      return createScroll(createEmptyState("folder", "正在读取文件列表", "…"));
    }
    if (files.paths.length === 0) {
      return createScroll(createEmptyState("folder", "这个工作区没有文件", "受版本控制的文件和未忽略的文件会显示在这里。"));
    }

    const nodes = treeFor(files.paths);
    const scroll = createScroll();
    const query = files.query.trim().toLowerCase();

    if (query) {
      const matches = flatFor(nodes).filter((file) => file.path.toLowerCase().includes(query));
      const letters = gitChangeLetters(state.git.status);
      if (matches.length === 0) {
        scroll.append(createEmptyState("file-search", "没有匹配的文件", `没有路径包含“${files.query.trim()}”的文件。`));
      }
      for (const file of matches.slice(0, maxSearchResults)) {
        scroll.append(createFileRow(file, 0, letters.get(file.path) ?? "", false));
      }
      if (matches.length > maxSearchResults) {
        scroll.append(createNote(`只显示前 ${maxSearchResults} 个结果，共 ${matches.length} 个。继续输入以缩小范围。`));
      }
      return scroll;
    }

    appendTree(
      nodes,
      0,
      new Set(files.openFolders),
      gitChangeLetters(state.git.status),
      files.activeFile,
      scroll,
    );
    if (files.truncated) scroll.append(createNote("文件太多，只列出前一部分。"));
    return scroll;
  }

  function createCode(path: string, text: string): HTMLElement {
    const code = document.createElement("div");
    code.className = "right-sidebar-files-code app-scrollbar-vertical app-scrollbar-horizontal";
    const language = detectCodeLanguage(path);
    const lines = highlightCodeLines(text, language);
    if (lines.length > 1 && lines[lines.length - 1]!.length === 0) lines.pop();
    lines.forEach((tokens, index) => {
      const row = document.createElement("div");
      row.className = "right-sidebar-files-code-line";
      const number = document.createElement("span");
      number.className = "right-sidebar-files-code-number";
      number.textContent = String(index + 1);
      const content = document.createElement("span");
      content.className = "right-sidebar-files-code-text";
      for (const token of tokens) {
        if (!token.scope) {
          content.append(document.createTextNode(token.text));
          continue;
        }
        const part = document.createElement("span");
        part.className = `code-token-${token.scope}`;
        part.textContent = token.text;
        content.append(part);
      }
      row.append(number, content);
      code.append(row);
    });
    return code;
  }

  /** Path breadcrumb. A narrow panel shows the parent folder and the file
   * name; a wide one shows every segment. */
  function createCrumbs(path: string): HTMLElement {
    const crumbs = document.createElement("div");
    crumbs.className = "right-sidebar-files-crumbs";
    crumbs.title = callbacks.resolvePath(path);
    const parts = path.split("/");
    parts.forEach((part, index) => {
      const last = index === parts.length - 1;
      const tail = index === parts.length - 2;
      const crumb = document.createElement("span");
      crumb.className = `right-sidebar-files-crumb${tail ? " tail" : ""}${last ? " last" : ""}`;
      crumb.textContent = part;
      crumbs.append(crumb);
    });
    return crumbs;
  }

  function createFileHeader(path: string): HTMLElement {
    const header = document.createElement("div");
    header.className = "right-sidebar-files-file-header";
    header.append(createCrumbs(path));
    return header;
  }

  /** The read-only view for files the editor cannot hold: loading, failed,
   * binary and truncated content. */
  function buildStaticFile(path: string, state: RightSidebarState): HTMLElement {
    const content: FileContentState | undefined = state.files.contents[path];
    const wrapper = document.createElement("div");
    wrapper.className = "right-sidebar-files-file";
    const header = createFileHeader(path);
    const badge = createStatusBadge(gitChangeLetters(state.git.status).get(path) ?? "");
    if (badge) header.append(badge);
    header.append(
      createIconButton("paperclip", "添加到输入区", () => callbacks.onAttachFile(path)),
      createIconButton("sync", "重新读取文件", () => callbacks.onReloadFile(path)),
    );
    wrapper.append(header);

    if (!content || content.loading) {
      wrapper.append(createScroll(createNote("正在读取文件…")));
      return wrapper;
    }
    if (content.error) {
      wrapper.append(createScroll(createEmptyState("file-text", "读取文件失败", content.error)));
      return wrapper;
    }
    const file = content.content;
    if (!file) {
      wrapper.append(createScroll(createNote("没有可显示的内容。")));
      return wrapper;
    }
    if (file.binary) {
      wrapper.append(createScroll(createEmptyState("file-text", "二进制文件", "这个文件无法作为文本预览。")));
      return wrapper;
    }
    if (file.text.length === 0) {
      wrapper.append(createScroll(createNote("空文件。")));
      return wrapper;
    }
    const previewOn = state.files.preview.includes(path);
    if (previewOn && isMarkdownPath(path)) {
      const preview = renderMarkdown(file.text, {
        className: "right-sidebar-files-preview",
        copyButtons: false,
      });
      wrapper.append(createScroll(preview));
    } else {
      wrapper.append(createCode(path, file.text));
    }
    if (file.truncated) {
      const footer = document.createElement("div");
      footer.className = "right-sidebar-files-note";
      footer.textContent = "文件过大，只显示前一部分，不能编辑或引用。";
      wrapper.append(footer);
    }
    return wrapper;
  }

  function createImageFile(path: string): ImageFile {
    const wrapper = document.createElement("div");
    wrapper.className = "right-sidebar-files-file";
    const header = createFileHeader(path);
    const message = createNote("");
    message.hidden = true;
    wrapper.append(header, message);
    return { path, wrapper, header, message, view: null, source: "", headerKey: "" };
  }

  function drawImageHeader(entry: ImageFile, state: RightSidebarState): void {
    const letter = gitChangeLetters(state.git.status).get(entry.path) ?? "";
    const key = `${entry.path}|${letter}`;
    if (key === entry.headerKey) return;
    entry.headerKey = key;

    const header = entry.header;
    header.replaceChildren(createCrumbs(entry.path));
    const badge = createStatusBadge(letter);
    if (badge) header.append(badge);
    // A picture tab exists only while the picture shows, so the toggle always
    // offers the source.
    if (isSvgPath(entry.path)) {
      header.append(createIconButton("code", "查看源码", () => callbacks.onTogglePreview(entry.path)));
    }
    header.append(
      createIconButton("paperclip", "添加到输入区", () => callbacks.onAttachFile(entry.path)),
      createIconButton("sync", "重新读取文件", () => callbacks.onReloadFile(entry.path)),
    );
  }

  function buildImageFile(path: string, state: RightSidebarState, mount: ImageMount): HTMLElement {
    let entry = imageFiles.get(path);
    if (!entry) {
      entry = createImageFile(path);
      imageFiles.set(path, entry);
    }
    drawImageHeader(entry, state);

    if (!("src" in mount)) {
      if (entry.view) entry.view.element.hidden = true;
      entry.message.textContent = mount.message;
      entry.message.hidden = false;
      return entry.wrapper;
    }
    if (!entry.view) {
      entry.view = createFileImageView({ src: mount.src, alt: path });
      entry.source = mount.src;
      entry.wrapper.insertBefore(entry.view.element, entry.message);
    } else if (entry.source !== mount.src) {
      entry.source = mount.src;
      entry.view.setSource(mount.src);
    }
    entry.view.element.hidden = false;
    entry.message.hidden = true;
    return entry.wrapper;
  }

  let annotationSeq = 0;

  type ScreenRect = { left: number; right: number; top: number; bottom: number };

  /** Where the selection sits on screen, or null when nothing is selected or
   * the selection is scrolled out of the editor. */
  function selectionRect(editor: FileEditor): ScreenRect | null {
    const view = editor.view;
    const selection = view.state.selection.main;
    if (selection.from === selection.to) return null;
    const from = view.coordsAtPos(selection.from);
    const to = view.coordsAtPos(selection.to);
    if (!from || !to) return null;
    const host = editor.host.getBoundingClientRect();
    const top = Math.min(from.top, to.top);
    const bottom = Math.max(from.bottom, to.bottom);
    if (bottom < host.top || top > host.bottom) return null;
    const sameLine = Math.abs(from.top - to.top) < 2;
    return { left: from.left, right: sameLine ? to.right : from.right, top, bottom };
  }

  function hideAnnotationPill(editor: FileEditor): void {
    editor.annotationUi.pill.classList.remove("visible");
  }

  /** Puts the pill above the selection, kept inside the editor box. */
  function placeAnnotationPill(editor: FileEditor): void {
    const pill = editor.annotationUi.pill;
    if (editor.host.hidden || editor.annotationInputOpen || editor.annotationDismissed) {
      hideAnnotationPill(editor);
      return;
    }
    const rect = selectionRect(editor);
    if (!rect) {
      hideAnnotationPill(editor);
      return;
    }
    const host = editor.host.getBoundingClientRect();
    pill.classList.add("visible");
    const width = pill.offsetWidth || 96;
    const edge = width / 2 + 8;
    const center = (rect.left + rect.right) / 2 - host.left;
    pill.style.left = `${Math.min(Math.max(center, edge), Math.max(host.width - edge, edge))}px`;
    pill.style.top = `${rect.top - host.top}px`;
    // Too little room above the selection: the pill drops below it instead.
    pill.classList.toggle("below", rect.top - host.top < 44);
  }

  function openAnnotationInput(editor: FileEditor): void {
    const ui = editor.annotationUi;
    const rect = selectionRect(editor);
    if (!rect) return;
    const selection = editor.view.state.selection.main;
    const from = Math.min(selection.from, selection.to);
    const to = Math.max(selection.from, selection.to);
    const { startLine, endLine } = rangeLines(editor.view.state.doc.toString(), from, to);
    ui.range.textContent = annotationRefLabel(editor.path, startLine, endLine);
    ui.text.value = "";
    ui.input.hidden = false;
    editor.annotationInputOpen = true;
    hideAnnotationPill(editor);

    const host = editor.host.getBoundingClientRect();
    const box = ui.input.getBoundingClientRect();
    const width = box.width || 268;
    const height = box.height || 170;
    const left = Math.min(Math.max(rect.left - host.left - 24, 10), Math.max(host.width - width - 10, 10));
    let top = rect.bottom - host.top + 8;
    // Near the bottom of the editor the card flips above the selection.
    if (top + height > host.height - 8) top = Math.max(rect.top - host.top - height - 8, 8);
    ui.input.style.left = `${left}px`;
    ui.input.style.top = `${top}px`;
    ui.text.focus();
  }

  function closeAnnotationInput(editor: FileEditor): void {
    if (!editor.annotationInputOpen) return;
    editor.annotationInputOpen = false;
    editor.annotationUi.input.hidden = true;
    placeAnnotationPill(editor);
  }

  function submitAnnotation(editor: FileEditor): void {
    const note = editor.annotationUi.text.value.trim();
    if (note.length === 0) {
      editor.annotationUi.text.focus();
      return;
    }
    addAnnotation(editor, note);
  }

  function addAnnotation(editor: FileEditor, note: string): void {
    const selection = editor.view.state.selection.main;
    const from = Math.min(selection.from, selection.to);
    const to = Math.max(selection.from, selection.to);
    const quote = to > from ? editor.view.state.doc.sliceString(from, to) : "";
    if (quote.length === 0) {
      closeAnnotationInput(editor);
      return;
    }
    annotationSeq += 1;
    editor.annotations = [
      ...editor.annotations,
      { id: `annotation-${annotationSeq}`, from, to, quote, note, added: false },
    ];
    editor.annotationNotice = "";
    editor.annotationInputOpen = false;
    editor.annotationUi.input.hidden = true;
    // Dropping the selection takes the pill with it.
    editor.view.dispatch({ selection: { anchor: to } });
    drawAnnotations(editor);
    syncAnnotationDecorations(editor);
    placeAnnotationPill(editor);
  }

  function addAnnotationToSession(editor: FileEditor, annotation: FileAnnotation): void {
    const text = editor.view.state.doc.toString();
    const anchor = resolveAnnotationAnchor(text, annotation);
    if (anchor.stale) return;
    const added = callbacks.onQuoteSelection({
      path: editor.path,
      from: anchor.from,
      to: anchor.to,
      text,
      unsaved: text !== editor.savedText,
      note: annotation.note,
    });
    editor.annotationNotice = added ? "" : "引用内容太多，先发送或删除一部分引用。";
    if (added) annotation.added = true;
    drawAnnotations(editor);
  }

  function removeAnnotation(editor: FileEditor, id: string): void {
    editor.annotations = editor.annotations.filter((annotation) => annotation.id !== id);
    editor.annotationNotice = "";
    drawAnnotations(editor);
    syncAnnotationDecorations(editor);
  }

  function clearAnnotations(editor: FileEditor): void {
    editor.annotations = [];
    editor.annotationNotice = "";
    drawAnnotations(editor);
    syncAnnotationDecorations(editor);
  }

  function createAnnotationCard(
    editor: FileEditor,
    annotation: FileAnnotation,
    number: number,
    text: string,
  ): HTMLElement {
    const anchor = resolveAnnotationAnchor(text, annotation);
    const card = document.createElement("div");
    card.className = "right-sidebar-files-annotation-card";
    if (annotation.added) card.classList.add("added");
    if (anchor.stale) card.classList.add("stale");

    const ref = document.createElement("div");
    ref.className = "right-sidebar-files-annotation-card-ref";
    const badge = document.createElement("span");
    badge.className = "right-sidebar-files-annotation-card-number";
    badge.textContent = String(number);
    const refText = document.createElement("span");
    refText.textContent = annotationRefLabel(editor.path, anchor.startLine, anchor.endLine);
    ref.append(badge, refText);

    const quote = document.createElement("div");
    quote.className = "right-sidebar-files-annotation-card-quote";
    quote.textContent = annotationQuotePreview(annotation.quote);

    const note = document.createElement("div");
    note.className = "right-sidebar-files-annotation-card-note";
    note.textContent = annotation.note;

    const add = document.createElement("button");
    add.type = "button";
    add.className = "right-sidebar-files-annotation-card-add";
    add.textContent = annotation.added ? "已加入" : "加入会话";
    add.disabled = annotation.added || anchor.stale;
    if (anchor.stale) add.title = "文件已改动，找不到这段内容";
    add.addEventListener("click", () => addAnnotationToSession(editor, annotation));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "right-sidebar-files-annotation-card-remove";
    remove.setAttribute("aria-label", "移除这条注释");
    remove.title = "移除这条注释";
    remove.append(createIcon("x"));
    remove.addEventListener("click", () => removeAnnotation(editor, annotation.id));

    card.append(ref, quote, note, add, remove);
    return card;
  }

  function drawAnnotations(editor: FileEditor): void {
    const ui = editor.annotationUi;
    const text = editor.view.state.doc.toString();
    ui.list.hidden = editor.annotations.length === 0;
    ui.listCount.textContent = `(${editor.annotations.length})`;
    ui.footHint.textContent = editor.annotationNotice || "每条注释单独加入输入区，注释只留在本机";
    ui.listBody.replaceChildren(
      ...editor.annotations.map((annotation, index) =>
        createAnnotationCard(editor, annotation, index + 1, text),
      ),
    );
  }

  /** Marks the lines that carry a note, in the text and next to the numbers. */
  function syncAnnotationDecorations(editor: FileEditor): void {
    const text = editor.view.state.doc.toString();
    const lines = new Set<number>();
    for (const annotation of editor.annotations) {
      const anchor = resolveAnnotationAnchor(text, annotation);
      for (let line = anchor.startLine; line <= anchor.endLine; line += 1) lines.add(line);
    }
    const list = [...lines].sort((a, b) => a - b);
    const on = list.length > 0;
    const effects: StateEffect<unknown>[] = [setAnnotatedLines.of(list), setAnnotationDots.of(list)];
    if (on !== editor.gutterOn) {
      editor.gutterOn = on;
      effects.push(editor.annotationGutter.reconfigure(on ? [annotationGutter] : []));
    }
    editor.view.dispatch({ effects });
  }

  /** Line numbers move when the file changes, so the notes follow after the
   * edit lands. */
  function queueAnnotationSync(editor: FileEditor): void {
    if (editor.annotationSyncQueued) return;
    editor.annotationSyncQueued = true;
    queueMicrotask(() => {
      editor.annotationSyncQueued = false;
      if (editor.destroyed) return;
      drawAnnotations(editor);
      syncAnnotationDecorations(editor);
    });
  }

  function bindAnnotationUi(editor: FileEditor): void {
    const ui = editor.annotationUi;
    // Keeping the press away from the editor keeps the selection alive.
    ui.pill.addEventListener("mousedown", (event) => event.preventDefault());
    ui.pill.addEventListener("click", () => openAnnotationInput(editor));
    ui.cancel.addEventListener("click", () => closeAnnotationInput(editor));
    ui.add.addEventListener("click", () => submitAnnotation(editor));
    ui.clear.addEventListener("click", () => clearAnnotations(editor));
    ui.text.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeAnnotationInput(editor);
        return;
      }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        submitAnnotation(editor);
      }
    });
  }

  function createEditor(path: string, text: string, editable: boolean): FileEditor {
    const wrapper = document.createElement("div");
    wrapper.className = "right-sidebar-files-file";
    const header = createFileHeader(path);
    const status = document.createElement("div");
    status.className = "right-sidebar-files-status";
    status.hidden = true;
    const host = document.createElement("div");
    host.className = "right-sidebar-files-editor";
    const statusbar = document.createElement("div");
    statusbar.className = "right-sidebar-files-statusbar";
    const previewHost = document.createElement("div");
    previewHost.className = "right-sidebar-scroll app-scrollbar-vertical";
    previewHost.hidden = true;
    wrapper.append(header, status, host, statusbar, previewHost);

    const annotationUi = createAnnotationUi();
    host.append(annotationUi.pill, annotationUi.input);
    wrapper.append(annotationUi.list);

    const editableCompartment = new Compartment();
    const wrapCompartment = new Compartment();
    const annotationGutterCompartment = new Compartment();
    const editor: FileEditor = {
      path,
      wrapper,
      header,
      status,
      statusbar,
      host,
      previewHost,
      view: null as unknown as EditorView,
      editable: editableCompartment,
      editableValue: editable,
      wrap: wrapCompartment,
      wrapOn: false,
      savedText: toDocumentText(text),
      lineEnding: detectLineEnding(text),
      conflict: false,
      error: "",
      hasSelection: false,
      reportedDirty: false,
      headerKey: "",
      annotations: [],
      annotationUi,
      annotationGutter: annotationGutterCompartment,
      gutterOn: false,
      annotationInputOpen: false,
      annotationDismissed: false,
      annotationNotice: "",
      annotationSyncQueued: false,
      destroyed: false,
    };

    editor.view = new EditorView({
      state: EditorState.create({
        doc: editor.savedText,
        extensions: [
          annotationGutterCompartment.of([]),
          lineNumbers(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          wrapCompartment.of([]),
          annotatedLinesField,
          annotationDotsField,
          history(),
          keymap.of([
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
            {
              key: "Mod-s",
              run: () => {
                void save(editor, false);
                return true;
              },
            },
          ]),
          syntaxHighlighting(fileHighlightStyle),
          languageExtension(path),
          EditorView.contentAttributes.of({ spellcheck: "false", "aria-label": `文件内容 ${path}` }),
          editableCompartment.of([EditorView.editable.of(editable), EditorState.readOnly.of(!editable)]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) reportDirty(editor);
            if (update.selectionSet || update.docChanged) {
              const selection = update.state.selection.main;
              editor.hasSelection = selection.from !== selection.to;
              const quote = header.querySelector<HTMLButtonElement>("[data-quote]");
              if (quote) quote.disabled = !editor.hasSelection || editor.previewHost.hidden === false;
              if (update.selectionSet) editor.annotationDismissed = false;
              placeAnnotationPill(editor);
              if (lastState) drawStatusbar(editor, lastState);
              if (update.docChanged && editor.annotations.length > 0) queueAnnotationSync(editor);
            }
          }),
        ],
      }),
      parent: host,
    });
    editor.view.scrollDOM.addEventListener("scroll", () => placeAnnotationPill(editor), { passive: true });
    bindAnnotationUi(editor);
    drawAnnotations(editor);
    return editor;
  }

  function reportDirty(editor: FileEditor): void {
    const dirty = editor.view.state.doc.toString() !== editor.savedText;
    if (dirty === editor.reportedDirty) return;
    editor.reportedDirty = dirty;
    callbacks.onDirtyChange(editor.path, dirty);
  }

  async function save(editor: FileEditor, overwrite: boolean): Promise<void> {
    if (editor.view.state.doc.toString() === editor.savedText && !overwrite) return;
    const text = toDiskText(editor.view.state.doc.toString(), editor.lineEnding);
    editor.error = "";
    try {
      const saved = await callbacks.onSaveFile(editor.path, text, overwrite);
      editor.conflict = !saved;
      if (saved) {
        editor.savedText = editor.view.state.doc.toString();
        reportDirty(editor);
      }
    } catch (cause) {
      editor.conflict = false;
      editor.error = errorText(cause);
    }
    lastFiles = null;
    if (lastState) render(lastState);
  }

  let lastState: RightSidebarState | null = null;

  /** Cursor position, selection size, language, line ending and file size,
   * under the editor. */
  function drawStatusbar(editor: FileEditor, state: RightSidebarState): void {
    const doc = editor.view.state.doc;
    const selection = editor.view.state.selection.main;
    const line = doc.lineAt(selection.head);
    const selected = Math.abs(selection.to - selection.from);
    const bytes = state.files.contents[editor.path]?.content?.size ?? 0;
    const text = (value: string, detail = false): HTMLElement => {
      const span = document.createElement("span");
      span.textContent = value;
      if (detail) span.className = "right-sidebar-files-statusbar-detail";
      return span;
    };
    const grow = document.createElement("span");
    grow.className = "right-sidebar-files-statusbar-grow";
    editor.statusbar.replaceChildren(
      text(`行 ${line.number}，列 ${selection.head - line.from + 1}`),
      text(selected > 0 ? `已选 ${selected} 字符` : `共 ${doc.lines} 行`),
      grow,
      text(languageLabel(editor.path)),
      text("UTF-8", true),
      text(editor.lineEnding === "crlf" ? "CRLF" : "LF", true),
      text(bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`, true),
    );
  }

  /** Wraps long lines instead of scrolling sideways. Local to the tab. */
  function toggleWrap(editor: FileEditor): void {
    editor.wrapOn = !editor.wrapOn;
    editor.view.dispatch({
      effects: editor.wrap.reconfigure(editor.wrapOn ? EditorView.lineWrapping : []),
    });
    if (lastState) drawHeader(editor, lastState);
  }

  function drawHeader(editor: FileEditor, state: RightSidebarState): void {
    const files = state.files;
    const content = files.contents[editor.path];
    const file = content?.content ?? null;
    const dirty = files.dirty.includes(editor.path);
    const locked = files.locked.includes(editor.path);
    const previewOn =
      files.preview.includes(editor.path) && (isMarkdownPath(editor.path) || isSvgPath(editor.path));
    // Only a markdown preview hides the editor text; SVG source keeps it.
    const quoteAllowed = !!file && !file.truncated && !(previewOn && isMarkdownPath(editor.path));
    const key = [
      editor.path,
      gitChangeLetters(state.git.status).get(editor.path) ?? "",
      dirty ? "dirty" : "",
      locked ? "locked" : "",
      files.agentLocked ? "agent" : "",
      previewOn ? "preview" : "",
      editor.wrapOn ? "wrap" : "",
      editor.conflict ? "conflict" : "",
      editor.error,
      editor.hasSelection ? "selection" : "",
      quoteAllowed ? "quote" : "",
      isHtmlPath(editor.path) ? "browser" : "",
    ].join("|");
    if (key === editor.headerKey) return;
    editor.headerKey = key;

    const header = editor.header;
    header.replaceChildren(createCrumbs(editor.path));
    if (dirty) {
      const dot = document.createElement("span");
      dot.className = "right-sidebar-files-dirty";
      dot.title = "有未保存的修改";
      dot.setAttribute("aria-label", "有未保存的修改");
      header.append(dot);
    }
    const badge = createStatusBadge(gitChangeLetters(state.git.status).get(editor.path) ?? "");
    if (badge) header.append(badge);

    const wrap = createIconButton("wrap-text", editor.wrapOn ? "关闭自动换行" : "自动换行", () =>
      toggleWrap(editor));
    wrap.setAttribute("aria-pressed", String(editor.wrapOn));
    header.append(wrap);

    if (file && !file.binary && (isMarkdownPath(editor.path) || isSvgPath(editor.path))) {
      const toggle = previewToggle(editor.path, previewOn);
      const preview = createIconButton(toggle.icon, toggle.label, () => callbacks.onTogglePreview(editor.path));
      preview.setAttribute("aria-pressed", String(previewOn));
      header.append(preview);
    }

    if (isHtmlPath(editor.path) && !isAbsoluteFileKey(editor.path)) {
      header.append(createIconButton("globe", "在浏览器中打开", () => callbacks.onOpenInBrowser(editor.path)));
    }

    const quote = createIconButton("message-square-text", "引用选中内容到会话", () => quoteSelection(editor));
    quote.dataset.quote = "true";
    quote.disabled = !quoteAllowed || !editor.hasSelection;
    header.append(quote);

    const lock = createIconButton(locked ? "lock" : "lock", locked ? "解锁" : "加锁", () =>
      callbacks.onToggleLock(editor.path));
    lock.setAttribute("aria-pressed", String(locked));
    if (files.agentLocked) {
      lock.disabled = true;
      lock.title = "Pi 正在运行，停止后才能改锁";
    }
    header.append(lock);

    const saveButton = createIconButton("check", "保存 (Ctrl+S)", () => void save(editor, false));
    saveButton.disabled = !dirty || !editor.editableValue;
    header.append(saveButton);

    header.append(
      createIconButton("paperclip", "添加到输入区", () => callbacks.onAttachFile(editor.path)),
      createIconButton("sync", "重新读取文件", () => callbacks.onReloadFile(editor.path)),
    );
  }

  function drawStatus(editor: FileEditor, state: RightSidebarState): void {
    const files = state.files;
    const status = editor.status;
    status.replaceChildren();
    status.hidden = true;

    if (editor.error) {
      status.hidden = false;
      status.append(createNote(editor.error));
      return;
    }
    if (editor.conflict) {
      status.hidden = false;
      status.append(createNote("文件已在磁盘上被修改。"));
      status.append(
        createIconButton("sync", "重新载入，丢弃我的修改", () => {
          editor.conflict = false;
          editor.headerKey = "";
          callbacks.onDiscardFile(editor.path);
        }),
        createIconButton("check", "覆盖保存", () => void save(editor, true)),
      );
      return;
    }
    const external = isAbsoluteFileKey(editor.path);
    const locked = files.locked.includes(editor.path);
    const dirty = files.dirty.includes(editor.path);
    let note = "";
    if (files.agentLocked) note = "Pi 正在运行，编辑已锁定，停止后可保存。";
    else if (locked) note = "已加锁，解锁后才能编辑。";
    else if (external) note = "工作区外的文件只能查看和引用。";
    else if (dirty) note = "有未保存的修改。";
    if (!note) return;
    status.hidden = false;
    status.append(createNote(note));
  }

  function quoteSelection(editor: FileEditor): void {
    const selection = editor.view.state.selection.main;
    if (selection.from === selection.to) return;
    const text = editor.view.state.doc.toString();
    callbacks.onQuoteSelection({
      path: editor.path,
      from: Math.min(selection.from, selection.to),
      to: Math.max(selection.from, selection.to),
      text,
      unsaved: text !== editor.savedText,
    });
  }

  function updateEditor(editor: FileEditor, state: RightSidebarState): void {
    const files = state.files;
    const content = files.contents[editor.path];
    const file = content?.content ?? null;
    const dirty = files.dirty.includes(editor.path);

    if (file && !file.binary && !dirty) {
      const doc = toDocumentText(file.text);
      if (doc !== editor.view.state.doc.toString()) {
        editor.savedText = doc;
        editor.lineEnding = detectLineEnding(file.text);
        editor.view.dispatch({ changes: { from: 0, to: editor.view.state.doc.length, insert: doc } });
      } else if (editor.savedText !== doc) {
        editor.savedText = doc;
        editor.lineEnding = detectLineEnding(file.text);
      }
    }

    const editable = !isAbsoluteFileKey(editor.path)
      && !!file
      && !file.binary
      && !file.truncated
      && !files.agentLocked
      && !files.locked.includes(editor.path);
    if (editable !== editor.editableValue) {
      editor.editableValue = editable;
      editor.view.dispatch({
        effects: editor.editable.reconfigure([
          EditorView.editable.of(editable),
          EditorState.readOnly.of(!editable),
        ]),
      });
    }

    const previewOn = files.preview.includes(editor.path) && isMarkdownPath(editor.path) && !!file;
    editor.host.hidden = previewOn;
    editor.previewHost.hidden = !previewOn;
    if (previewOn) closeAnnotationInput(editor);
    placeAnnotationPill(editor);
    if (previewOn && file) {
      editor.previewHost.replaceChildren(
        renderMarkdown(file.text, { className: "right-sidebar-files-preview", copyButtons: false }),
      );
    }

    editor.statusbar.hidden = previewOn;
    drawHeader(editor, state);
    drawStatus(editor, state);
    drawStatusbar(editor, state);
  }

  function buildFile(path: string, state: RightSidebarState): HTMLElement {
    const content = state.files.contents[path];
    const file = content?.content ?? null;
    if (!file) return buildStaticFile(path, state);
    const mount = imageMountFor(path, file, state.files.preview);
    if (mount) return buildImageFile(path, state, mount);
    if (file.binary || file.truncated) return buildStaticFile(path, state);

    let editor = editors.get(path);
    if (!editor) {
      const editable = !isAbsoluteFileKey(path) && !state.files.agentLocked && !state.files.locked.includes(path);
      editor = createEditor(path, file.text, editable);
      editors.set(path, editor);
    }
    updateEditor(editor, state);
    return editor.wrapper;
  }

  function dropClosedFiles(state: RightSidebarState): void {
    const tabs = state.files.tabs;
    for (const [path, editor] of editors) {
      if (tabs.includes(path)) continue;
      editor.destroyed = true;
      editor.view.destroy();
      editors.delete(path);
    }
    for (const [path, entry] of imageFiles) {
      if (tabs.includes(path)) continue;
      entry.view?.destroy();
      imageFiles.delete(path);
    }
  }

  function render(state: RightSidebarState): void {
    lastState = state;
    const files = state.files;
    if (files === lastFiles && state.git.status === lastStatus && state.projectPath === lastProjectPath) return;
    const activeChanged = files.activeFile !== lastActiveFile;
    lastFiles = files;
    lastStatus = state.git.status;
    lastProjectPath = state.projectPath;
    lastActiveFile = files.activeFile;

    dropClosedFiles(state);

    if (input.value !== files.query) input.value = files.query;
    toolbar.hidden = files.activeFile !== null;

    // 目录树刷新时刷新图标转完整圈，完成后在工具栏记下刷新时间。
    loadingFiles = files.loading;
    refreshSpin.setActive(files.loading, refreshButton.querySelector("svg"));
    if (wasLoadingFiles && !files.loading) refreshNote.textContent = `已刷新 ${clockTime()}`;
    wasLoadingFiles = files.loading;

    const previous = body.querySelector<HTMLElement>(".right-sidebar-scroll, .right-sidebar-files-code");
    const scrollTop = previous?.scrollTop ?? 0;
    const scrollLeft = previous?.scrollLeft ?? 0;

    const next = files.activeFile === null ? buildTree(state) : buildFile(files.activeFile, state);
    if (next !== mounted) {
      body.replaceChildren(next);
      mounted = next;
    }

    if (!activeChanged && next === mounted) {
      const current = body.querySelector<HTMLElement>(".right-sidebar-scroll, .right-sidebar-files-code");
      if (current) {
        current.scrollTop = scrollTop;
        current.scrollLeft = scrollLeft;
      }
    }
  }

  return { element, render };
}
