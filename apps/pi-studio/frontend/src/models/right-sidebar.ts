export type RightSidebarView = "changes" | "files" | "browser";

export type GitViewMode = "changes" | "history";

export interface GitFileChange {
  path: string;
  original?: string;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  unmerged?: boolean;
  stagedAdded: number;
  stagedRemoved: number;
  added: number;
  removed: number;
  binary?: boolean;
}

export interface GitStatus {
  repository: boolean;
  root?: string;
  branch?: string;
  detached?: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
  added: number;
  removed: number;
  changes: GitFileChange[];
}

export interface GitDiff {
  path: string;
  diff: string;
  truncated: boolean;
  binary: boolean;
}

export interface GitRef {
  name: string;
  kind: string;
}

export interface GitCommit {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  date: string;
  subject: string;
  refs?: GitRef[];
}

export interface GitHistory {
  repository: boolean;
  branch?: string;
  commits: GitCommit[];
}

export interface GitCommitFile {
  path: string;
  original?: string;
  status: string;
}

export interface WorkspaceFiles {
  root: string;
  git: boolean;
  paths: string[];
  truncated: boolean;
}

export interface WorkspaceFileContent {
  path: string;
  size: number;
  text: string;
  binary: boolean;
  truncated: boolean;
  /** Modification time in Unix milliseconds. A write passes it back. */
  modTime?: number;
}

export interface WorkspaceFileWrite {
  path: string;
  size: number;
  modTime?: number;
  /** True when the file changed on disk and nothing was written. */
  conflict: boolean;
}

export interface BrowserPageInfo {
  url: string;
  title: string;
  frameable: boolean;
  reason?: string;
}
