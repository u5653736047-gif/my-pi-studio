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
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";

import { errorText } from "../../lib/errors";
import { renderMarkdown } from "../../lib/markdown";
import type { WorkspaceFileContent } from "../../models/right-sidebar";
import { detectCodeLanguage, highlightCodeLines } from "../../state/code-highlight";
import { detectLineEnding, toDiskText, toDocumentText, type LineEnding } from "../../state/file-edit";
import { buildFileTree, flattenFiles, type FileTreeNode, type FlatFile } from "../../state/file-tree";
import { imageDataUrl, isSvgPath, svgDataUrl } from "../../state/image-view";
import { gitChangeLetters, isAbsoluteFileKey, workspaceFileIcon } from "../../state/right-sidebar";
import type { FileContentState, RightSidebarState } from "../../state/right-sidebar-store";
import { createFileImageView, type FileImageView } from "../file-image-view/file-image-view";
import { createIcon, type IconName } from "../icon/icon";
import { createEmptyState, createIconButton, createStatusBadge } from "../right-sidebar/right-sidebar-parts";

/** A selection the user wants to send to the session. Offsets index the
 * editor text, which uses "\n" line breaks. */
export type FileSelection = {
  path: string;
  from: number;
  to: number;
  text: string;
  unsaved: boolean;
};

export type RightSidebarFilesCallbacks = {
  onOpenFile(path: string): void;
  onAttachFile(path: string): void;
  onFileQuery(query: string): void;
  onToggleFolder(path: string): void;
  onReloadFile(path: string): void;
  /** Reloads from disk and drops the unsaved buffer. */
  onDiscardFile(path: string): void;
  onTogglePreview(path: string): void;
  onToggleLock(path: string): void;
  onDirtyChange(path: string, dirty: boolean): void;
  /** Resolves to true when the file was written, false on a conflict. */
  onSaveFile(path: string, text: string, overwrite: boolean): Promise<boolean>;
  onQuoteSelection(selection: FileSelection): void;
  resolvePath(relative: string): string;
};

export type RightSidebarFilesView = {
  element: HTMLElement;
  render(state: RightSidebarState): void;
};

const maxSearchResults = 200;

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
  host: HTMLElement;
  previewHost: HTMLElement;
  view: EditorView;
  editable: Compartment;
  editableValue: boolean;
  savedText: string;
  lineEnding: LineEnding;
  conflict: boolean;
  error: string;
  hasSelection: boolean;
  reportedDirty: boolean;
  headerKey: string;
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
  toolbar.append(searchBox);

  const body = document.createElement("div");
  body.className = "right-sidebar-files-body";
  element.append(toolbar, body);

  input.addEventListener("input", () => callbacks.onFileQuery(input.value));

  let lastFiles: RightSidebarState["files"] | null = null;
  let lastStatus: RightSidebarState["git"]["status"] | null = null;
  let lastProjectPath: string | null = null;
  let lastActiveFile: string | null = null;
  let mounted: HTMLElement | null = null;

  let treeSource: string[] | null = null;
  let tree: FileTreeNode[] = [];
  let flat: FlatFile[] = [];

  const editors = new Map<string, FileEditor>();
  const imageFiles = new Map<string, ImageFile>();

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

  function createFileHeader(path: string): HTMLElement {
    const header = document.createElement("div");
    header.className = "right-sidebar-files-file-header";
    const pathText = document.createElement("span");
    pathText.className = "right-sidebar-files-file-path";
    pathText.textContent = path;
    pathText.title = callbacks.resolvePath(path);
    header.append(pathText);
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
    header.replaceChildren();
    const pathText = document.createElement("span");
    pathText.className = "right-sidebar-files-file-path";
    pathText.textContent = entry.path;
    pathText.title = callbacks.resolvePath(entry.path);
    header.append(pathText);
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

  function createEditor(path: string, text: string, editable: boolean): FileEditor {
    const wrapper = document.createElement("div");
    wrapper.className = "right-sidebar-files-file";
    const header = createFileHeader(path);
    const status = document.createElement("div");
    status.className = "right-sidebar-files-status";
    status.hidden = true;
    const host = document.createElement("div");
    host.className = "right-sidebar-files-editor";
    const previewHost = document.createElement("div");
    previewHost.className = "right-sidebar-scroll app-scrollbar-vertical";
    previewHost.hidden = true;
    wrapper.append(header, status, host, previewHost);

    const editableCompartment = new Compartment();
    const editor: FileEditor = {
      path,
      wrapper,
      header,
      status,
      host,
      previewHost,
      view: null as unknown as EditorView,
      editable: editableCompartment,
      editableValue: editable,
      savedText: toDocumentText(text),
      lineEnding: detectLineEnding(text),
      conflict: false,
      error: "",
      hasSelection: false,
      reportedDirty: false,
      headerKey: "",
    };

    editor.view = new EditorView({
      state: EditorState.create({
        doc: editor.savedText,
        extensions: [
          lineNumbers(),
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
            }
          }),
        ],
      }),
      parent: host,
    });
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
      editor.conflict ? "conflict" : "",
      editor.error,
      editor.hasSelection ? "selection" : "",
      quoteAllowed ? "quote" : "",
    ].join("|");
    if (key === editor.headerKey) return;
    editor.headerKey = key;

    const header = editor.header;
    header.replaceChildren();
    const pathText = document.createElement("span");
    pathText.className = "right-sidebar-files-file-path";
    pathText.textContent = editor.path;
    pathText.title = callbacks.resolvePath(editor.path);
    header.append(pathText);
    if (dirty) {
      const dot = document.createElement("span");
      dot.className = "right-sidebar-files-dirty";
      dot.title = "有未保存的修改";
      dot.setAttribute("aria-label", "有未保存的修改");
      header.append(dot);
    }
    const badge = createStatusBadge(gitChangeLetters(state.git.status).get(editor.path) ?? "");
    if (badge) header.append(badge);

    if (file && !file.binary && (isMarkdownPath(editor.path) || isSvgPath(editor.path))) {
      const toggle = previewToggle(editor.path, previewOn);
      const preview = createIconButton(toggle.icon, toggle.label, () => callbacks.onTogglePreview(editor.path));
      preview.setAttribute("aria-pressed", String(previewOn));
      header.append(preview);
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
    if (previewOn && file) {
      editor.previewHost.replaceChildren(
        renderMarkdown(file.text, { className: "right-sidebar-files-preview", copyButtons: false }),
      );
    }

    drawHeader(editor, state);
    drawStatus(editor, state);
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
