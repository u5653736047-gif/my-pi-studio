import {
  Studio,
  events,
  type AgentPreset as GeneratedAgentPreset,
  type AgentPresetInput as GeneratedAgentPresetInput,
  type BrowserPageInfo as GeneratedBrowserPageInfo,
  type CreateSessionInput as GeneratedCreateSessionInput,
  type GitCommit as GeneratedGitCommit,
  type GitCommitFile as GeneratedGitCommitFile,
  type GitDiff as GeneratedGitDiff,
  type GitFileChange as GeneratedGitFileChange,
  type GitHistory as GeneratedGitHistory,
  type GitRef as GeneratedGitRef,
  type GitStatus as GeneratedGitStatus,
  type ModelProviderInfo as GeneratedModelProviderInfo,
  type ModelSelection as GeneratedModelSelection,
  type PiSyncInfo as GeneratedPiSyncInfo,
  type PiSyncOptions as GeneratedPiSyncOptions,
  type PiSyncSummary as GeneratedPiSyncSummary,
  type SessionEvent as GeneratedSessionEvent,
  type SessionInfo as GeneratedSessionInfo,
  type StudioSettings as GeneratedStudioSettings,
  type UpdateSettings as GeneratedUpdateSettings,
  type UpdateStatus as GeneratedUpdateStatus,
  type WorkspaceFileContent as GeneratedWorkspaceFileContent,
  type WorkspaceFiles as GeneratedWorkspaceFiles,
  type WorkspaceFileWrite as GeneratedWorkspaceFileWrite,
} from "../generated/mygo";
import type { AuthLoginResult, AuthPrompt, AuthProvider } from "../models/auth";
import type { ModelProvider, ModelSelection } from "../models/model";
import type { PiSyncInfo, PiSyncOptions, PiSyncSummary } from "../models/pi-sync";
import type { PromptImageInput } from "../models/prompt-image";
import type { AgentPreset, AgentPresetInput } from "../models/preset";
import type {
  ProjectTrustInfo,
  ResourceSettings,
  ResourceSnapshot,
} from "../models/resources";
import type {
  BrowserPageInfo,
  GitCommit,
  GitCommitFile,
  GitDiff,
  GitFileChange,
  GitHistory,
  GitRef,
  GitStatus,
  LocalPageInfo,
  WorkspaceFileContent,
  WorkspaceImage,
  WorkspaceFiles,
  WorkspaceFileWrite,
} from "../models/right-sidebar";
import type { CreateSessionInput, ForkSessionTarget, Session, SessionEvent } from "../models/session";
import type { UpdateSettings, UpdateStatus } from "../models/update";
import {
  studioSettingsVersion,
  type StudioSettings,
  type StudioTheme,
  type StudioToolExpansion,
} from "../models/studio-settings";
import { normalizeTerminalSettings } from "../state/terminal";

export const studioApi = {
  async answerAuthPrompt(promptID: string, value: string): Promise<void> {
    await Studio.answerAuthPrompt(promptID, value);
  },
  async cancelAuthLogin(loginID: string): Promise<void> {
    await Studio.cancelAuthLogin(loginID);
  },
  async createAgentPreset(input: AgentPresetInput): Promise<AgentPreset> {
    return toAgentPreset(await Studio.createAgentPreset(toGeneratedAgentPresetInput(input)));
  },
  async compactSession(sessionID: string): Promise<void> {
    await Studio.compactSession(sessionID);
  },
  async createSession(input: CreateSessionInput): Promise<Session> {
    return toSession(await Studio.createSession(toGeneratedCreateSessionInput(input)));
  },
  async deleteAgentPreset(id: string): Promise<void> {
    await Studio.deleteAgentPreset(id);
  },
  async deleteSession(sessionID: string): Promise<void> {
    await Studio.deleteSession(sessionID);
  },
  async exportToPi(options: PiSyncOptions): Promise<PiSyncSummary> {
    return toPiSyncSummary(await Studio.exportToPi(toGeneratedPiSyncOptions(options)));
  },
  async forkSession(sessionID: string, target: ForkSessionTarget = {}): Promise<Session> {
    return toSession(await Studio.forkSession({
      sessionId: sessionID,
      ...(target.piEntryId ? { entryId: target.piEntryId } : {}),
      ...(target.piMessageTimestamp ? { messageTimestamp: target.piMessageTimestamp } : {}),
    }));
  },
  async getPiSyncInfo(): Promise<PiSyncInfo> {
    return toPiSyncInfo(await Studio.getPiSyncInfo());
  },
  async getProjectTrust(projectPath: string): Promise<ProjectTrustInfo> {
    return Studio.getProjectTrust(projectPath);
  },
  async getResourceSettings(): Promise<ResourceSettings> {
    return Studio.getResourceSettings();
  },
  async getStudioSettings(): Promise<StudioSettings> {
    return toStudioSettings(await Studio.getStudioSettings());
  },
  async getUpdateStatus(): Promise<UpdateStatus> {
    return toUpdateStatus(await Studio.getUpdateStatus());
  },
  async gitCommitFiles(projectPath: string, hash: string): Promise<GitCommitFile[]> {
    const files = await Studio.gitCommitFiles(projectPath, hash);
    return files.map(toGitCommitFile);
  },
  async gitDiff(projectPath: string, path: string, staged: boolean): Promise<GitDiff> {
    return toGitDiff(await Studio.gitDiff(projectPath, path, staged));
  },
  async gitHistory(projectPath: string, limit: number): Promise<GitHistory> {
    return toGitHistory(await Studio.gitHistory(projectPath, limit));
  },
  async gitStatus(projectPath: string): Promise<GitStatus> {
    return toGitStatus(await Studio.gitStatus(projectPath));
  },
  async hasStudioSettings(): Promise<boolean> {
    return Studio.hasStudioSettings();
  },
  async importFromPi(): Promise<PiSyncSummary> {
    return toPiSyncSummary(await Studio.importFromPi());
  },
  async listAgentPresets(): Promise<AgentPreset[]> {
    const presets = await Studio.listAgentPresets();
    return presets.map(toAgentPreset);
  },
  async listResources(sessionID: string, projectPath: string): Promise<ResourceSnapshot> {
    return Studio.listResources(sessionID, projectPath);
  },
  async listAuthProviders(): Promise<AuthProvider[]> {
    const providers = await Studio.listAuthProviders();
    return providers.map(toAuthProvider);
  },
  async listConfiguredModelProviders(): Promise<ModelProvider[]> {
    const providers = await Studio.listConfiguredModelProviders();
    return providers.map(toModelProvider);
  },
  async listSessions(): Promise<Session[]> {
    const sessions = await Studio.listSessions();
    return sessions.map(toSession);
  },
  async listWorkspaceFiles(projectPath: string): Promise<WorkspaceFiles> {
    return toWorkspaceFiles(await Studio.listWorkspaceFiles(projectPath));
  },
  async openExternalURL(raw: string): Promise<void> {
    await Studio.openExternalURL(raw);
  },
  pickProject: () => Studio.pickProject(),
  pickPromptFiles: () => Studio.pickPromptFiles(),
  pickPromptFolders: () => Studio.pickPromptFolders(),
  pickTerminalExecutable: () => Studio.pickTerminalExecutable(),
  pickWorkspaceFile: () => Studio.pickWorkspaceFile(),
  async probeBrowserPage(raw: string): Promise<BrowserPageInfo> {
    return toBrowserPageInfo(await Studio.probeBrowserPage(raw));
  },
  async probeLocalPage(projectPath: string, path: string): Promise<LocalPageInfo> {
    return Studio.probeLocalPage(projectPath, path);
  },
  async readExternalFile(path: string): Promise<WorkspaceFileContent> {
    return toWorkspaceFileContent(await Studio.readExternalFile(path));
  },
  async readWorkspaceFile(projectPath: string, path: string): Promise<WorkspaceFileContent> {
    return toWorkspaceFileContent(await Studio.readWorkspaceFile(projectPath, path));
  },
  async writeWorkspaceFile(
    projectPath: string,
    path: string,
    text: string,
    expectedSize: number,
    expectedModTime: number,
  ): Promise<WorkspaceFileWrite> {
    return toWorkspaceFileWrite(
      await Studio.writeWorkspaceFile(projectPath, path, text, expectedSize, expectedModTime),
    );
  },
  async projectSessions(projectPath: string): Promise<Session[]> {
    const sessions = await Studio.projectSessions(projectPath);
    return sessions.map(toSession);
  },
  async removeAuthCredential(providerID: string): Promise<void> {
    await Studio.removeAuthCredential(providerID);
  },
  async renameSession(sessionID: string, name: string): Promise<void> {
    await Studio.renameSession(sessionID, name);
  },
  async saveResourceSettings(settings: ResourceSettings): Promise<ResourceSettings> {
    return Studio.saveResourceSettings(settings);
  },
  async reloadResources(sessionID: string): Promise<ResourceSnapshot> {
    return Studio.reloadResources(sessionID);
  },
  async saveStudioSettings(settings: StudioSettings): Promise<void> {
    await Studio.saveStudioSettings(toGeneratedStudioSettings(settings));
  },
  async saveUpdateSettings(settings: UpdateSettings): Promise<void> {
    await Studio.saveUpdateSettings(toGeneratedUpdateSettings(settings));
  },
  async sendPrompt(sessionID: string, message: string, images: PromptImageInput[] = []): Promise<void> {
    if (images.length === 0) {
      await Studio.sendPrompt(sessionID, message);
      return;
    }
    await Studio.sendPromptWithImages(sessionID, message, images.map((image) => ({
      name: image.name,
      mime: image.mime,
      data: image.data,
    })));
  },
  async setProjectTrust(projectPath: string, trusted: boolean): Promise<ProjectTrustInfo> {
    return Studio.setProjectTrust(projectPath, trusted);
  },
  async setSessionModel(sessionID: string, selection: ModelSelection): Promise<void> {
    await Studio.setSessionModel(sessionID, toGeneratedModelSelection(selection));
  },
  async setWindowButtonsTheme(theme: "light" | "dark"): Promise<void> {
    await Studio.setWindowButtonsTheme(theme);
  },
  async sessionEvents(sessionID: string): Promise<SessionEvent[]> {
    const items = await Studio.sessionEvents(sessionID);
    return items.map(toSessionEvent);
  },
  async shutdownAll(): Promise<void> {
    await Studio.shutdownAll();
  },
  async startAuthLogin(providerID: string, loginID: string): Promise<void> {
    await Studio.startAuthLogin(providerID, loginID);
  },
  async stopSession(sessionID: string): Promise<void> {
    await Studio.stopSession(sessionID);
  },
  async checkForUpdates(): Promise<void> {
    await Studio.checkForUpdates();
  },
  async updateAgentPreset(id: string, input: AgentPresetInput): Promise<AgentPreset> {
    return toAgentPreset(await Studio.updateAgentPreset(id, toGeneratedAgentPresetInput(input)));
  },
} as const;

export function onSessionChanged(listener: (session: Session) => void): () => void {
  return events.sessionChanged.on((info) => listener(toSession(info)));
}

export function onSessionEvent(listener: (event: SessionEvent) => void): () => void {
  return events.sessionEvent.on((event) => listener(toSessionEvent(event)));
}

export function onAuthPrompt(listener: (prompt: AuthPrompt) => void): () => void {
  return events.authPrompt.on((prompt) => listener(toAuthPrompt(prompt)));
}

export function onAuthLoginResult(listener: (result: AuthLoginResult) => void): () => void {
  return events.authLoginResult.on((result) => listener(toAuthLoginResult(result)));
}

export function onUpdateChanged(listener: (status: UpdateStatus) => void): () => void {
  return events.updateChanged.on((status) => listener(toUpdateStatus(status)));
}

function toAuthProvider(info: { id?: string; name?: string; credentialType?: string }): AuthProvider {
  return {
    id: info.id ?? "",
    name: info.name ?? "",
    credentialType: info.credentialType || undefined,
  };
}

function toModelProvider(info: GeneratedModelProviderInfo): ModelProvider {
  return {
    id: info.id ?? "",
    name: info.name ?? "",
    models: (info.models ?? []).map((model) => ({
      id: model.id ?? "",
      name: model.name ?? "",
      reasoning: model.reasoning ?? false,
      thinkingLevels: model.thinkingLevels ?? [],
    })),
  };
}

function toStudioSettings(info: GeneratedStudioSettings): StudioSettings {
  const providerId = info.defaultModel.providerId.trim();
  const modelId = info.defaultModel.modelId.trim();
  const thinkingLevel = info.defaultModel.thinkingLevel?.trim() ?? "";
  const presetId = info.selectedAgentPresetId.trim();
  return {
    version: info.version > 0 ? info.version : studioSettingsVersion,
    theme: parseStudioTheme(info.theme),
    defaultModel: providerId && modelId
      ? { providerId, modelId, thinkingLevel: thinkingLevel || "medium" }
      : null,
    selectedAgentPresetId: presetId || null,
    testModelAccepted: info.testModelAccepted,
    toolDisplay: {
      successExpansion: parseStudioToolExpansion(info.toolDisplay.successExpansion),
      failureExpansion: parseStudioToolExpansion(info.toolDisplay.failureExpansion),
    },
    terminal: normalizeTerminalSettings(info.terminal),
    updates: { prereleases: info.updates?.prereleases ?? false },
  };
}

function toGeneratedStudioSettings(settings: StudioSettings): GeneratedStudioSettings {
  return {
    version: settings.version > 0 ? settings.version : studioSettingsVersion,
    theme: settings.theme ?? "",
    defaultModel: settings.defaultModel
      ? toGeneratedModelSelection(settings.defaultModel)
      : { providerId: "", modelId: "", thinkingLevel: "" },
    selectedAgentPresetId: settings.selectedAgentPresetId ?? "",
    testModelAccepted: settings.testModelAccepted,
    toolDisplay: {
      successExpansion: settings.toolDisplay.successExpansion ?? "",
      failureExpansion: settings.toolDisplay.failureExpansion ?? "",
    },
    terminal: normalizeTerminalSettings(settings.terminal),
    updates: { prereleases: settings.updates?.prereleases ?? false },
  };
}

function parseStudioTheme(raw: string): StudioTheme | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "light") return "light";
  if (normalized === "dark") return "dark";
  return null;
}

function parseStudioToolExpansion(raw: string): StudioToolExpansion | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "collapsed") return "collapsed";
  if (normalized === "expanded") return "expanded";
  return null;
}

function toGeneratedUpdateSettings(settings: UpdateSettings): GeneratedUpdateSettings {
  return {
    automaticChecks: settings.automaticChecks,
    automaticDownloads: settings.automaticDownloads,
    prereleases: settings.prereleases,
  };
}

function toUpdateStatus(status: GeneratedUpdateStatus): UpdateStatus {
  return {
    enabled: status.enabled ?? false,
    currentVersion: status.currentVersion ?? "",
    availableVersion: status.availableVersion || null,
    automaticChecks: status.automaticChecks ?? true,
    automaticDownloads: status.automaticDownloads ?? false,
    prereleases: status.prereleases ?? false,
    lastCheck: status.lastCheck || null,
  };
}

function toGeneratedPiSyncOptions(options: PiSyncOptions): GeneratedPiSyncOptions {
  return { includeSessions: options.includeSessions ?? false };
}

function toPiSyncInfo(info: GeneratedPiSyncInfo): PiSyncInfo {
  return {
    piAgentDir: info.piAgentDir,
    studioAgentDir: info.studioAgentDir,
    piExists: info.piExists,
    studioAgentExists: info.studioAgentExists,
  };
}

function toPiSyncSummary(summary: GeneratedPiSyncSummary): PiSyncSummary {
  return {
    filesAdded: summary.filesAdded,
    filesUpdated: summary.filesUpdated,
    filesUnchanged: summary.filesUnchanged,
    filesSkipped: summary.filesSkipped,
    entriesAdded: summary.entriesAdded,
    entriesUpdated: summary.entriesUpdated,
    entriesUnchanged: summary.entriesUnchanged,
    sessionsCopied: summary.sessionsCopied,
    sessionsUpdated: summary.sessionsUpdated,
    sessionsSkipped: summary.sessionsSkipped,
    sessionsConflicts: summary.sessionsConflicts,
    backupDir: summary.backupDir || undefined,
    errors: summary.errors.length > 0 ? [...summary.errors] : undefined,
  };
}

function toAuthPrompt(prompt: {
  loginId?: string;
  promptId?: string;
  providerId?: string;
  type?: string;
  message?: string;
  placeholder?: string;
  options?: { id?: string; label?: string; description?: string }[];
}): AuthPrompt {
  return {
    loginId: prompt.loginId ?? "",
    promptId: prompt.promptId ?? "",
    providerId: prompt.providerId ?? "",
    type: prompt.type ?? "text",
    message: prompt.message ?? "",
    placeholder: prompt.placeholder || undefined,
    options: prompt.options?.map((option) => ({
      id: option.id ?? "",
      label: option.label ?? "",
      description: option.description || undefined,
    })),
  };
}

function toAuthLoginResult(result: {
  loginId?: string;
  providerId?: string;
  success?: boolean;
  cancelled?: boolean;
  error?: string;
}): AuthLoginResult {
  return {
    loginId: result.loginId ?? "",
    providerId: result.providerId ?? "",
    success: result.success ?? false,
    cancelled: result.cancelled || undefined,
    error: result.error || undefined,
  };
}

function toGeneratedModelSelection(selection: ModelSelection): GeneratedModelSelection {
  return {
    providerId: selection.providerId,
    modelId: selection.modelId,
    thinkingLevel: selection.thinkingLevel,
  };
}

function toGeneratedAgentPresetInput(input: AgentPresetInput): GeneratedAgentPresetInput {
  return {
    name: input.name,
    tools: [...input.tools],
  };
}

function toAgentPreset(preset: GeneratedAgentPreset): AgentPreset {
  return {
    id: preset.id ?? "",
    name: preset.name ?? "",
    tools: preset.tools ? [...preset.tools] : [],
    createdAt: preset.createdAt ?? "",
    updatedAt: preset.updatedAt ?? "",
  };
}

function toGeneratedCreateSessionInput(input: CreateSessionInput): GeneratedCreateSessionInput {
  return {
    name: input.name ?? "",
    projectPath: input.projectPath,
    allowDuplicate: input.allowDuplicate,
    providerId: input.providerId,
    modelId: input.modelId,
    thinkingLevel: input.thinkingLevel,
    presetName: input.presetName,
    tools: input.tools ? [...input.tools] : undefined,
  };
}

function toSession(info: GeneratedSessionInfo): Session {
  return {
    id: info.id ?? "",
    name: info.name ?? "",
    projectPath: info.projectPath ?? "",
    state: info.state ?? "unknown",
    hasUserMessages: info.hasUserMessages ?? false,
    model: info.model ?? "",
    modelProviderId: info.modelProviderId || undefined,
    modelId: info.modelId || undefined,
    thinkingLevel: info.thinkingLevel || undefined,
    presetName: info.presetName || undefined,
    tools: info.tools ? [...info.tools] : undefined,
    runtime: info.runtime ?? "",
    createdAt: info.createdAt ?? "",
    updatedAt: info.updatedAt ?? "",
    lastError: info.lastError || undefined,
  };
}

function toSessionEvent(event: GeneratedSessionEvent): SessionEvent {
  return {
    sequence: event.sequence ?? 0,
    sessionId: event.sessionId ?? "",
    kind: event.kind ?? "unknown",
    name: event.name ?? "",
    data: event.data,
    time: event.time ?? "",
  };
}

function toGitStatus(status: GeneratedGitStatus): GitStatus {
  return {
    repository: status.repository ?? false,
    root: status.root || undefined,
    branch: status.branch || undefined,
    detached: status.detached || undefined,
    upstream: status.upstream || undefined,
    ahead: status.ahead ?? 0,
    behind: status.behind ?? 0,
    added: status.added ?? 0,
    removed: status.removed ?? 0,
    changes: (status.changes ?? []).map(toGitFileChange),
  };
}

function toGitFileChange(change: GeneratedGitFileChange): GitFileChange {
  return {
    path: change.path ?? "",
    original: change.original || undefined,
    indexStatus: change.indexStatus ?? ".",
    worktreeStatus: change.worktreeStatus ?? ".",
    staged: change.staged ?? false,
    unstaged: change.unstaged ?? false,
    untracked: change.untracked ?? false,
    unmerged: change.unmerged || undefined,
    stagedAdded: change.stagedAdded ?? 0,
    stagedRemoved: change.stagedRemoved ?? 0,
    added: change.added ?? 0,
    removed: change.removed ?? 0,
    binary: change.binary || undefined,
  };
}

function toGitDiff(diff: GeneratedGitDiff): GitDiff {
  return {
    path: diff.path ?? "",
    diff: diff.diff ?? "",
    truncated: diff.truncated ?? false,
    binary: diff.binary ?? false,
  };
}

function toGitHistory(history: GeneratedGitHistory): GitHistory {
  return {
    repository: history.repository ?? false,
    branch: history.branch || undefined,
    commits: (history.commits ?? []).map(toGitCommit),
  };
}

function toGitCommit(commit: GeneratedGitCommit): GitCommit {
  return {
    hash: commit.hash ?? "",
    shortHash: commit.shortHash ?? "",
    parents: commit.parents ? [...commit.parents] : [],
    author: commit.author ?? "",
    date: commit.date ?? "",
    subject: commit.subject ?? "",
    refs: commit.refs?.map(toGitRef),
  };
}

function toGitRef(ref: GeneratedGitRef): GitRef {
  return { name: ref.name ?? "", kind: ref.kind ?? "" };
}

function toGitCommitFile(file: GeneratedGitCommitFile): GitCommitFile {
  return {
    path: file.path ?? "",
    original: file.original || undefined,
    status: file.status ?? "",
  };
}

function toWorkspaceFiles(files: GeneratedWorkspaceFiles): WorkspaceFiles {
  return {
    root: files.root ?? "",
    git: files.git ?? false,
    paths: files.paths ? [...files.paths] : [],
    truncated: files.truncated ?? false,
  };
}

function toWorkspaceFileContent(content: GeneratedWorkspaceFileContent): WorkspaceFileContent {
  return {
    path: content.path ?? "",
    size: content.size ?? 0,
    text: content.text ?? "",
    binary: content.binary ?? false,
    truncated: content.truncated ?? false,
    modTime: content.modTime ?? 0,
    image: toWorkspaceImage(content),
  };
}

function toWorkspaceImage(content: GeneratedWorkspaceFileContent): WorkspaceImage | undefined {
  const image = content.image;
  if (!image) return undefined;
  return { mime: image.mime ?? "", data: image.data ?? "" };
}

function toWorkspaceFileWrite(result: GeneratedWorkspaceFileWrite): WorkspaceFileWrite {
  return {
    path: result.path ?? "",
    size: result.size ?? 0,
    modTime: result.modTime ?? 0,
    conflict: result.conflict ?? false,
  };
}

function toBrowserPageInfo(info: GeneratedBrowserPageInfo): BrowserPageInfo {
  return {
    url: info.url ?? "",
    title: info.title ?? "",
    frameable: info.frameable ?? false,
    reason: info.reason || undefined,
  };
}
