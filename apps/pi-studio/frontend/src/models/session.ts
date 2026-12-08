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

export interface ForkSessionTarget {
  piEntryId?: string;
  piMessageTimestamp?: number;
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

export interface SessionMetrics {
  context: {
    tokens: number | null;
    window: number;
    percent: number | null;
  };
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
  cacheHitRatePercent: number | null;
  averageOutputTokensPerSecond: number | null;
}

export interface SessionEvent {
  sequence: number;
  sessionId: string;
  kind: string;
  name: string;
  data?: unknown;
  time: string;
}
