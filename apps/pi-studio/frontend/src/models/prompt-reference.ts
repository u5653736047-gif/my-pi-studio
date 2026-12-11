/** A selected range of a file the user sent to the session. The text is
 * inlined into the prompt, so it always matches what the user saw. */
export type PromptReference = {
  id: string;
  /** Absolute path of the file. */
  path: string;
  /** Path shown to the user, relative to the workspace when possible. */
  relativePath: string;
  /** First selected line, 1-based and inclusive. */
  startLine: number;
  /** Last selected line, 1-based and inclusive. */
  endLine: number;
  text: string;
  /** True when the selection was longer than the per-reference limit. */
  truncated: boolean;
  /** Lines in the selection before any clipping. */
  originalLines: number;
  /** Fence language, or "text". */
  language: string;
  note?: string;
  /** True when the text comes from an unsaved editor buffer. */
  unsaved?: boolean;
};
