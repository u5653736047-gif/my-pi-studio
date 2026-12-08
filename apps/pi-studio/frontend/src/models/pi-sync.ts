export type PiSyncOperation = "import" | "export";

export interface PiSyncInfo {
  piAgentDir: string;
  studioAgentDir: string;
  piExists: boolean;
  studioAgentExists: boolean;
}

export interface PiSyncOptions {
  includeSessions?: boolean;
}

export interface PiSyncSummary {
  filesAdded: number;
  filesUpdated: number;
  filesUnchanged: number;
  filesSkipped: number;
  entriesAdded: number;
  entriesUpdated: number;
  entriesUnchanged: number;
  sessionsCopied: number;
  sessionsUpdated: number;
  sessionsSkipped: number;
  sessionsConflicts: number;
  backupDir?: string;
  errors?: string[];
}
