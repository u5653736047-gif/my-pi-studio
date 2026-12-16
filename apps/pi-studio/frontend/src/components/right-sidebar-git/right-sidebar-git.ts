import "./right-sidebar-git.css";

import type { GitCommit, GitCommitFile, GitViewMode } from "../../models/right-sidebar";
import {
  commitGraphLaneCount,
  commitGraphWidth,
  commitLaneX,
  COMMIT_ROW_HEIGHT,
  COMMIT_ROW_MIDDLE,
  layoutCommitGraph,
  type CommitGraphRow,
} from "../../state/commit-graph";
import { parseUnifiedDiff } from "../../state/diff";
import {
  formatCommitTime,
  gitChangeCount,
  gitChangeGroups,
  groupGitChanges,
  splitPath,
  type GitChangeGroupId,
  type GitChangeItem,
} from "../../state/right-sidebar";
import type { CommitFilesState, DiffState, RightSidebarState } from "../../state/right-sidebar-store";
import { createIcon } from "../icon/icon";
import { createActionSpin, createInlineError } from "../loading/loading";
import {
  createEmptyState,
  createIconButton,
  createStats,
  createStatusBadge,
} from "../right-sidebar/right-sidebar-parts";

export type RightSidebarGitCallbacks = {
  onGitMode(mode: GitViewMode): void;
  onToggleGroup(group: GitChangeGroupId): void;
  onToggleChange(id: string): void;
  onToggleCommit(hash: string): void;
  onRefresh(): void;
  onAskPiCommit(): void;
  onAttachFile(path: string): void;
  onOpenFile(path: string): void;
};

export type RightSidebarGitView = {
  element: HTMLElement;
  render(state: RightSidebarState): void;
};

const svgNamespace = "http://www.w3.org/2000/svg";

function svgElement<K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] {
  return document.createElementNS(svgNamespace, tag);
}

function createNote(text: string): HTMLElement {
  const note = document.createElement("div");
  note.className = "right-sidebar-git-note";
  note.textContent = text;
  return note;
}

function createScroll(...children: HTMLElement[]): HTMLElement {
  const scroll = document.createElement("div");
  scroll.className = "right-sidebar-scroll app-scrollbar-vertical";
  scroll.append(...children);
  return scroll;
}

/** The trunk is drawn with the stronger line color, other lanes with the text color. */
function laneColor(lane: number): string {
  return lane === 0 ? "var(--line-strong)" : "var(--text-soft)";
}

function refRank(kind: string): number {
  if (kind === "head") return 0;
  if (kind === "branch") return 1;
  if (kind === "remote") return 2;
  if (kind === "tag") return 3;
  return 4;
}

function createRefChip(name: string, kind: "head" | "more" | "", title: string): HTMLElement {
  const chip = document.createElement("span");
  chip.className = `right-sidebar-git-ref${kind ? ` ${kind}` : ""}`;
  chip.textContent = name;
  chip.title = title;
  return chip;
}

export function createRightSidebarGit(callbacks: RightSidebarGitCallbacks): RightSidebarGitView {
  const element = document.createElement("div");
  element.className = "right-sidebar-view";
  element.setAttribute("aria-label", "变更");
  element.hidden = true;

  let lastGit: RightSidebarState["git"] | null = null;
  let lastHistory: RightSidebarState["history"] | null = null;
  let lastMode: GitViewMode | null = null;
  let lastProjectPath: string | null = null;
  let refreshing = false;
  const refreshSpin = createActionSpin();

  function createErrorBanner(message: string): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "right-sidebar-git-error";
    wrapper.append(createInlineError({ message, onRetry: callbacks.onRefresh }));
    return wrapper;
  }

  function createGraph(row: CommitGraphRow, width: number, options: { head?: boolean; working?: boolean }): SVGSVGElement {
    const svg = svgElement("svg");
    svg.setAttribute("class", `right-sidebar-git-commit-graph${options.working ? " working" : ""}`);
    svg.setAttribute("viewBox", `0 0 ${width} ${COMMIT_ROW_HEIGHT}`);
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(COMMIT_ROW_HEIGHT));
    svg.setAttribute("aria-hidden", "true");
    row.paths.forEach((data, index) => {
      const path = svgElement("path");
      path.setAttribute("d", data);
      path.style.stroke = laneColor(row.pathLanes[index] ?? row.lane);
      svg.append(path);
    });
    const x = commitLaneX(row.lane);
    const y = COMMIT_ROW_MIDDLE;
    if (options.head) {
      const ring = svgElement("circle");
      ring.setAttribute("class", "head-ring");
      ring.setAttribute("cx", String(x));
      ring.setAttribute("cy", String(y));
      ring.setAttribute("r", "7");
      svg.append(ring);
    }
    const dot = svgElement("circle");
    dot.setAttribute("class", options.head ? "head-dot" : "");
    dot.setAttribute("cx", String(x));
    dot.setAttribute("cy", String(y));
    dot.setAttribute("r", "3.5");
    svg.append(dot);
    return svg;
  }

  function createDiff(diffState: DiffState | undefined): HTMLElement {
    const box = document.createElement("div");
    box.className = "right-sidebar-git-change-diff";
    if (!diffState || diffState.loading) {
      box.append(createNote("正在读取差异…"));
      return box;
    }
    if (diffState.error) {
      box.append(createNote(diffState.error));
      return box;
    }
    const diff = diffState.diff;
    if (!diff) {
      box.append(createNote("没有可显示的差异。"));
      return box;
    }
    if (diff.binary) {
      box.append(createNote("二进制文件，无法显示差异。"));
      return box;
    }
    const lines = parseUnifiedDiff(diff.diff);
    if (lines.length === 0) {
      box.append(createNote("没有可显示的差异。"));
      return box;
    }
    const code = document.createElement("div");
    code.className = "right-sidebar-git-diff-code app-scrollbar-vertical app-scrollbar-horizontal";
    for (const line of lines) {
      const row = document.createElement("div");
      row.className = `right-sidebar-git-diff-line ${line.kind}`;
      const number = document.createElement("span");
      number.className = "right-sidebar-git-diff-number";
      number.textContent = line.number === null ? "" : String(line.number);
      const marker = document.createElement("span");
      marker.className = "right-sidebar-git-diff-marker";
      marker.textContent = line.marker;
      const text = document.createElement("span");
      text.className = "right-sidebar-git-diff-text";
      text.textContent = line.text;
      row.append(number, marker, text);
      code.append(row);
    }
    if (diff.truncated) code.append(createNote("差异过大，只显示前一部分。"));
    box.append(code);
    return box;
  }

  function createChange(item: GitChangeItem, git: RightSidebarState["git"]): HTMLElement {
    const wrapper = document.createElement("div");
    const expanded = git.expanded.includes(item.id);
    wrapper.className = `right-sidebar-git-change${expanded ? " expanded" : ""}`;

    const row = document.createElement("div");
    row.className = "right-sidebar-git-change-row";

    const main = document.createElement("button");
    main.type = "button";
    main.className = "right-sidebar-git-change-main";
    main.title = item.path;
    main.setAttribute("aria-expanded", String(expanded));
    main.addEventListener("click", () => callbacks.onToggleChange(item.id));

    const { name, dir } = splitPath(item.path);
    const nameText = document.createElement("span");
    nameText.className = "right-sidebar-git-change-name";
    nameText.textContent = name;
    const dirText = document.createElement("span");
    dirText.className = "right-sidebar-git-change-dir";
    dirText.textContent = dir;
    main.append(nameText, dirText);

    const badge = createStatusBadge(item.status);
    if (badge) main.prepend(badge);

    const stats = document.createElement("span");
    stats.className = "right-sidebar-git-change-stats";
    if (item.binary) {
      stats.textContent = "二进制";
    } else {
      const added = document.createElement("span");
      added.className = "right-sidebar-stat-added";
      added.textContent = `+${item.added}`;
      const removed = document.createElement("span");
      removed.className = "right-sidebar-stat-removed";
      removed.textContent = `-${item.removed}`;
      stats.append(added, removed);
    }
    main.append(stats);

    const actions = document.createElement("span");
    actions.className = "right-sidebar-git-change-actions";
    actions.append(
      createIconButton("paperclip", "添加到输入区", () => callbacks.onAttachFile(item.path)),
      createIconButton("file", "在文件中查看", () => callbacks.onOpenFile(item.path)),
    );

    row.append(main, actions);
    wrapper.append(row);
    if (expanded) wrapper.append(createDiff(git.diffs[item.id]));
    return wrapper;
  }

  function createGroup(
    id: GitChangeGroupId,
    label: string,
    items: GitChangeItem[],
    state: RightSidebarState,
  ): HTMLElement {    const section = document.createElement("section");
    section.className = "right-sidebar-git-group";

    const expanded = state.git.groups[id] === true;
    const header = document.createElement("button");
    header.type = "button";
    header.className = "right-sidebar-git-group-header";
    header.setAttribute("aria-expanded", String(expanded));
    header.addEventListener("click", () => callbacks.onToggleGroup(id));

    const chevron = document.createElement("span");
    chevron.className = "right-sidebar-git-group-chevron";
    chevron.setAttribute("aria-hidden", "true");
    chevron.append(createIcon("chevron-right"));

    const text = document.createElement("span");
    text.textContent = label;

    const count = document.createElement("span");
    count.className = "right-sidebar-tab-count right-sidebar-git-group-count";
    count.textContent = String(items.length);

    header.append(chevron, text, count);
    section.append(header);
    if (expanded) {
      for (const item of items) section.append(createChange(item, state.git));
    }
    return section;
  }

  function createChanges(state: RightSidebarState): HTMLElement[] {
    const groups = groupGitChanges(state.git.status);
    const nodes: HTMLElement[] = [];
    for (const group of gitChangeGroups) {
      const items = groups[group.id];
      if (items.length === 0) continue;
      nodes.push(createGroup(group.id, group.name, items, state));
    }
    if (nodes.length === 0) {
      nodes.push(createEmptyState("check", "没有未提交的更改", "工作区是干净的。"));
    }
    return nodes;
  }

  function createWorkingRow(lane: number, width: number, count: number, status: NonNullable<RightSidebarState["git"]["status"]>): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "right-sidebar-git-commit";
    wrapper.style.setProperty("--lane", String(lane));
    wrapper.style.setProperty("--lane-color", laneColor(lane));

    const row = document.createElement("button");
    row.type = "button";
    row.className = "right-sidebar-git-commit-row";
    row.title = "回到更改视图";
    row.addEventListener("click", () => callbacks.onGitMode("changes"));
    row.append(
      createGraph(
        { hash: "", lane, paths: [`M ${commitLaneX(lane)} ${COMMIT_ROW_MIDDLE} V ${COMMIT_ROW_HEIGHT}`], pathLanes: [lane] },
        width,
        { working: true },
      ),
    );

    const body = document.createElement("span");
    body.className = "right-sidebar-git-commit-body";
    const subject = document.createElement("span");
    subject.className = "right-sidebar-git-commit-subject";
    subject.textContent = "未提交的更改";
    const meta = document.createElement("span");
    meta.className = "right-sidebar-git-commit-meta";
    const countText = document.createElement("span");
    countText.textContent = `${count} 个文件`;
    meta.append(countText, createStats(status.added, status.removed));
    body.append(subject, meta);
    row.append(body);

    wrapper.append(row);
    return wrapper;
  }

  function createCommitFile(file: GitCommitFile): HTMLElement {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "right-sidebar-git-change-main right-sidebar-git-commit-file";
    row.title = file.original ? `${file.original} → ${file.path}` : file.path;
    row.addEventListener("click", () => callbacks.onOpenFile(file.path));

    const { name, dir } = splitPath(file.path);
    const nameText = document.createElement("span");
    nameText.className = "right-sidebar-git-change-name";
    nameText.textContent = name;
    const dirText = document.createElement("span");
    dirText.className = "right-sidebar-git-change-dir";
    dirText.textContent = dir;
    row.append(nameText, dirText);

    const badge = createStatusBadge(file.status);
    if (badge) row.prepend(badge);
    return row;
  }

  function createCommitFiles(files: CommitFilesState | undefined): HTMLElement {
    const box = document.createElement("div");
    box.className = "right-sidebar-git-commit-files";
    if (!files || files.loading) {
      box.append(createNote("正在读取文件…"));
      return box;
    }
    if (files.error) {
      box.append(createNote(files.error));
      return box;
    }
    if (files.files.length === 0) {
      box.append(createNote("这个提交没有文件变更。"));
      return box;
    }
    for (const file of files.files) box.append(createCommitFile(file));
    return box;
  }

  function createCommit(
    commit: GitCommit,
    row: CommitGraphRow,
    width: number,
    expanded: boolean,
    files: CommitFilesState | undefined,
  ): HTMLElement {
    const wrapper = document.createElement("div");
    const head = commit.refs?.some((ref) => ref.kind === "head") === true;
    const hasRefs = (commit.refs?.length ?? 0) > 0;
    wrapper.className = `right-sidebar-git-commit${expanded ? " expanded" : ""}${hasRefs ? " has-refs" : ""}`;
    wrapper.style.setProperty("--lane", String(row.lane));
    wrapper.style.setProperty("--lane-color", laneColor(row.lane));

    const button = document.createElement("button");
    button.type = "button";
    button.className = "right-sidebar-git-commit-row";
    button.setAttribute("aria-expanded", String(expanded));
    button.title = commit.subject;
    button.addEventListener("click", () => callbacks.onToggleCommit(commit.hash));
    button.append(createGraph(row, width, { head }));

    const body = document.createElement("span");
    body.className = "right-sidebar-git-commit-body";
    const subject = document.createElement("span");
    subject.className = "right-sidebar-git-commit-subject";
    subject.textContent = commit.subject;

    const meta = document.createElement("span");
    meta.className = "right-sidebar-git-commit-meta";
    const refs = [...(commit.refs ?? [])].sort((left, right) => refRank(left.kind) - refRank(right.kind));
    const others = refs.filter((ref) => ref.kind !== "head");
    if (head) meta.append(createRefChip("HEAD", "head", "当前检出的提交"));
    const first = others[0];
    if (first) meta.append(createRefChip(first.name, "", first.name));
    if (others.length > 1) {
      const hidden = others.slice(1);
      meta.append(createRefChip(`+${hidden.length}`, "more", hidden.map((ref) => ref.name).join("\n")));
    }
    const hash = document.createElement("span");
    hash.className = "right-sidebar-git-commit-hash";
    hash.textContent = commit.shortHash;
    const time = document.createElement("span");
    time.className = "right-sidebar-git-commit-time";
    time.textContent = formatCommitTime(commit.date);
    time.title = `${commit.author} · ${new Date(commit.date).toLocaleString()}`;
    const author = document.createElement("span");
    author.className = "right-sidebar-git-commit-author";
    author.textContent = commit.author;
    author.title = commit.author;
    meta.append(hash, time, author);

    body.append(subject, meta);
    button.append(body);
    wrapper.append(button);
    if (expanded) wrapper.append(createCommitFiles(files));
    return wrapper;
  }

  function createHistory(state: RightSidebarState): HTMLElement[] {
    const { history, git } = state;
    const nodes: HTMLElement[] = [];
    const status = git.status;

    const rows = layoutCommitGraph(history.commits);
    const width = Math.max(36, commitGraphWidth(Math.max(1, commitGraphLaneCount(rows))));
    const headLane = rows[0]?.lane ?? 0;

    if (status && gitChangeCount(status) > 0) {
      nodes.push(createWorkingRow(headLane, width, gitChangeCount(status), status));
    }
    if (history.error) {
      nodes.push(createErrorBanner(`读取提交历史失败：${history.error}`));
      if (history.commits.length === 0) return nodes;
    }
    if (history.commits.length === 0) {
      if (history.loading || !history.loaded) {
        nodes.push(createEmptyState("git-branch", "正在读取提交历史", "…"));
      } else {
        nodes.push(createEmptyState("git-branch", "还没有提交", "这个仓库还没有任何提交。"));
      }
      return nodes;
    }
    rows.forEach((row, index) => {
      const commit = history.commits[index];
      if (commit) {
        nodes.push(createCommit(commit, row, width, history.expanded.includes(commit.hash), history.files[commit.hash]));
      }
    });
    return nodes;
  }

  function createToolbar(state: RightSidebarState): HTMLElement {
    const toolbar = document.createElement("div");
    toolbar.className = "right-sidebar-toolbar";
    const status = state.git.status;
    const historyMode = state.gitMode === "history";

    if (status?.repository) {
      const branch = document.createElement("span");
      branch.className = "right-sidebar-git-branch";
      const head = state.history.commits[0]?.shortHash;
      const branchName = status.detached ? (head ? `分离 HEAD ${head}` : "分离 HEAD") : status.branch || "无分支";
      branch.title = status.upstream ? `${branchName} · 上游 ${status.upstream}` : branchName;

      const icon = document.createElement("span");
      icon.className = "right-sidebar-git-branch-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.append(createIcon("git-branch"));
      const name = document.createElement("span");
      name.className = "right-sidebar-git-branch-name";
      name.textContent = branchName;
      branch.append(icon, name);
      toolbar.append(branch);

      if (status.ahead > 0 || status.behind > 0) {
        const tracking = document.createElement("span");
        tracking.className = "right-sidebar-git-ahead";
        const parts: string[] = [];
        if (status.ahead > 0) parts.push(`↑${status.ahead}`);
        if (status.behind > 0) parts.push(`↓${status.behind}`);
        tracking.textContent = parts.join(" ");
        tracking.title = status.upstream ? "与上游分支的差距" : "与远程分支的差距";
        toolbar.append(tracking);
      }

      if (historyMode) {
        if (state.history.loaded) {
          const summary = document.createElement("span");
          summary.className = "right-sidebar-git-ahead right-sidebar-git-toolbar-end";
          summary.textContent = `${state.history.commits.length} 个提交`;
          toolbar.append(summary);
        }
      } else {
        const stats = createStats(status.added, status.removed);
        stats.title = "新增和删除的行数";
        toolbar.append(stats);
      }
    }

    const refreshButton = createIconButton("sync", "刷新", () => {
      if (!refreshing) callbacks.onRefresh();
    });
    refreshButton.dataset.gitRefresh = "true";
    toolbar.append(refreshButton);
    return toolbar;
  }

  function createFooter(): HTMLElement {
    const footer = document.createElement("div");
    footer.className = "right-sidebar-footer";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button subtle right-sidebar-git-commit-button";
    const icon = document.createElement("span");
    icon.className = "button-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.append(createIcon("sparkles"));
    button.append(icon, "让 Pi 提交这些变更");
    button.addEventListener("click", callbacks.onAskPiCommit);
    footer.append(button);
    return footer;
  }

  function build(state: RightSidebarState): HTMLElement[] {
    if (!state.projectPath) {
      return [createScroll(createEmptyState("folder", "还没有工作区", "选择工作区后，这里会显示更改和提交历史。"))];
    }

    const status = state.git.status;
    const nodes: HTMLElement[] = [createToolbar(state)];

    if (!status?.repository) {
      if (state.git.error) {
        nodes.push(createScroll(createErrorBanner(`读取 git 状态失败：${state.git.error}`)));
        return nodes;
      }
      const title = state.git.loading ? "正在读取 git 状态" : "此工作区不是 git 仓库";
      const hint = state.git.loading ? "…" : "初始化 git 仓库后，这里会显示更改和提交历史。";
      nodes.push(createScroll(createEmptyState("git-branch", title, hint)));
      return nodes;
    }

    if (state.gitMode === "history") {
      nodes.push(createScroll(...createHistory(state)));
      return nodes;
    }

    const changeNodes = createChanges(state);
    if (state.git.error) {
      changeNodes.unshift(createErrorBanner(`刷新 git 状态失败：${state.git.error}`));
    }
    nodes.push(createScroll(...changeNodes));
    if (gitChangeCount(status) > 0) nodes.push(createFooter());
    return nodes;
  }

  function render(state: RightSidebarState): void {
    const modeChanged = state.gitMode !== lastMode;
    if (state.git === lastGit && state.history === lastHistory && !modeChanged && state.projectPath === lastProjectPath) {
      return;
    }
    lastGit = state.git;
    lastHistory = state.history;
    lastMode = state.gitMode;
    lastProjectPath = state.projectPath;

    const previous = element.querySelector<HTMLElement>(".right-sidebar-scroll");
    const scrollTop = previous?.scrollTop ?? 0;
    const scrollLeft = previous?.scrollLeft ?? 0;

    element.replaceChildren(...build(state));
    refreshing = state.git.loading || state.history.loading;
    refreshSpin.setActive(refreshing, element.querySelector("[data-git-refresh] svg"));

    if (!modeChanged) {
      const next = element.querySelector<HTMLElement>(".right-sidebar-scroll");
      if (next) {
        next.scrollTop = scrollTop;
        next.scrollLeft = scrollLeft;
      }
    }
  }

  return { element, render };
}
