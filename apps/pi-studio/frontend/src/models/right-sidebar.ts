export type RightSidebarView = "changes" | "files" | "browser" | "info";

export type GitViewMode = "changes" | "history";

/** One workspace HTML file the browser panel renders through the local page
 * service. */
export type LocalPageInfo = {
  /** Loopback address the frame loads. */
  url: string;
  /** Loopback address shared by every file of one workspace. */
  baseUrl: string;
  exists: boolean;
  title: string;
  /** Modification time in Unix milliseconds. */
  modTime: number;
};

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

export interface WorkspaceImage {
  /** MIME type of the encoded picture, for example image/png. */
  mime: string;
  /** Base64 payload. Empty when the picture is too large to send. */
  data: string;
}

export interface WorkspaceFileContent {
  path: string;
  size: number;
  text: string;
  binary: boolean;
  truncated: boolean;
  /** Present for raster pictures. SVG files arrive as text instead. */
  image?: WorkspaceImage;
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
