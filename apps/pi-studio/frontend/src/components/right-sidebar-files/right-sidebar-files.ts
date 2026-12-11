import "./right-sidebar-files.css";

import { tokenizeCodeLine } from "../../state/code-highlight";
import { buildFileTree, flattenFiles, type FileTreeNode, type FlatFile } from "../../state/file-tree";
import { gitChangeLetters, workspaceFileIcon } from "../../state/right-sidebar";
import type { FileContentState, RightSidebarState } from "../../state/right-sidebar-store";
import { createIcon, type IconName } from "../icon/icon";
import { createEmptyState, createIconButton, createStatusBadge } from "../right-sidebar/right-sidebar-parts";

export type RightSidebarFilesCallbacks = {
  onOpenFile(path: string): void;
  onAttachFile(path: string): void;
  onFileQuery(query: string): void;
  onToggleFolder(path: string): void;
  onReloadFile(path: string): void;
  resolvePath(relative: string): string;
};

export type RightSidebarFilesView = {
  element: HTMLElement;
  render(state: RightSidebarState): void;
};

const maxSearchResults = 200;
const maxHighlightedLineLength = 4000;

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
  let lastStatus: RightSidebarState["git"]["status"] = null;
  let lastProjectPath: string | null = null;
  let lastActiveFile: string | null = null;

  let treeSource: string[] | null = null;
  let tree: FileTreeNode[] = [];
  let flat: FlatFile[] = [];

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

  function createCode(text: string): HTMLElement {
    const code = document.createElement("div");
    code.className = "right-sidebar-files-code app-scrollbar-vertical app-scrollbar-horizontal";
    const lines = text.split(/\r?\n/);
    if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
    lines.forEach((line, index) => {
      const row = document.createElement("div");
      row.className = "right-sidebar-files-code-line";
      const number = document.createElement("span");
      number.className = "right-sidebar-files-code-number";
      number.textContent = String(index + 1);
      const content = document.createElement("span");
      content.className = "right-sidebar-files-code-text";
      if (line.length > maxHighlightedLineLength) {
        content.textContent = line;
      } else {
        for (const token of tokenizeCodeLine(line)) {
          if (token.kind === "plain") {
            content.append(token.text);
            continue;
          }
          const part = document.createElement("span");
          part.className = `conversation-view-token-${token.kind}`;
          part.textContent = token.text;
          content.append(part);
        }
      }
      row.append(number, content);
      code.append(row);
    });
    return code;
  }

  function buildFile(path: string, state: RightSidebarState): HTMLElement {
    const content: FileContentState | undefined = state.files.contents[path];
    const wrapper = document.createElement("div");
    wrapper.className = "right-sidebar-files-file";

    const header = document.createElement("div");
    header.className = "right-sidebar-files-file-header";
    const pathText = document.createElement("span");
    pathText.className = "right-sidebar-files-file-path";
    pathText.textContent = path;
    pathText.title = callbacks.resolvePath(path);
    header.append(pathText);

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
    wrapper.append(createCode(file.text));
    if (file.truncated) {
      const footer = document.createElement("div");
      footer.className = "right-sidebar-files-note";
      footer.textContent = "文件过大，只显示前一部分。";
      wrapper.append(footer);
    }
    return wrapper;
  }

  function render(state: RightSidebarState): void {
    const files = state.files;
    const status = state.git.status;
    if (files === lastFiles && status === lastStatus && state.projectPath === lastProjectPath) return;
    const activeChanged = files.activeFile !== lastActiveFile;
    lastFiles = files;
    lastStatus = status;
    lastProjectPath = state.projectPath;
    lastActiveFile = files.activeFile;

    if (input.value !== files.query) input.value = files.query;
    toolbar.hidden = files.activeFile !== null;

    const previous = body.querySelector<HTMLElement>(".right-sidebar-scroll, .right-sidebar-files-code");
    const scrollTop = previous?.scrollTop ?? 0;
    const scrollLeft = previous?.scrollLeft ?? 0;

    body.replaceChildren(files.activeFile === null ? buildTree(state) : buildFile(files.activeFile, state));

    if (!activeChanged) {
      const next = body.querySelector<HTMLElement>(".right-sidebar-scroll, .right-sidebar-files-code");
      if (next) {
        next.scrollTop = scrollTop;
        next.scrollLeft = scrollLeft;
      }
    }
  }

  return { element, render };
}
