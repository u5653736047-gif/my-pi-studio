import {
  Studio,
  events,
  type AgentPreset as GeneratedAgentPreset,
  type AgentPresetInput as GeneratedAgentPresetInput,
  type CreateSessionInput as GeneratedCreateSessionInput,
  type ModelProviderInfo as GeneratedModelProviderInfo,
  type ModelSelection as GeneratedModelSelection,
  type SessionEvent as GeneratedSessionEvent,
  type SessionInfo as GeneratedSessionInfo,
} from "../generated/mygo";
import type { AuthLoginResult, AuthPrompt, AuthProvider } from "../models/auth";
import type { ModelProvider, ModelSelection } from "../models/model";
import type { AgentPreset, AgentPresetInput } from "../models/preset";
import type { CreateSessionInput, Session, SessionEvent } from "../models/session";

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
  async listAgentPresets(): Promise<AgentPreset[]> {
    const presets = await Studio.listAgentPresets();
    return presets.map(toAgentPreset);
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
  pickProject: () => Studio.pickProject(),
  pickPromptFiles: () => Studio.pickPromptFiles(),
  pickPromptFolders: () => Studio.pickPromptFolders(),
  async projectSessions(projectPath: string): Promise<Session[]> {
    const sessions = await Studio.projectSessions(projectPath);
    return sessions.map(toSession);
  },
  async removeAuthCredential(providerID: string): Promise<void> {
    await Studio.removeAuthCredential(providerID);
  },
  async sendPrompt(sessionID: string, message: string): Promise<void> {
    await Studio.sendPrompt(sessionID, message);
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
