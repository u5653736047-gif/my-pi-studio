export interface UpdateStatus {
  enabled: boolean;
  currentVersion: string;
  availableVersion: string | null;
  automaticChecks: boolean;
  automaticDownloads: boolean;
  prereleases: boolean;
  lastCheck: string | null;
}

export interface UpdateSettings {
  automaticChecks: boolean;
  automaticDownloads: boolean;
  prereleases: boolean;
}
