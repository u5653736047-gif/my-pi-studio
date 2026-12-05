export interface CreateSessionInput {
  name?: string;
  projectPath: string;
  allowDuplicate: boolean;
  providerId?: string;
  modelId?: string;
  thinkingLevel?: string;
  presetName?: string;
  tools?: string[];
}

export interface Session {
  id: string;
  name: string;
  projectPath: string;
  state: string;
  hasUserMessages: boolean;
  model: string;
  modelProviderId?: string;
  modelId?: string;
  thinkingLevel?: string;
  presetName?: string;
  tools?: string[];
  runtime: string;
  createdAt: string;
  updatedAt: string;
  lastError?: string;
}

export interface SessionEvent {
  sequence: number;
  sessionId: string;
  kind: string;
  name: string;
  data?: unknown;
  time: string;
}
