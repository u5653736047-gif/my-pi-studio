export interface AgentPreset {
  id: string;
  name: string;
  tools: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AgentPresetInput {
  name: string;
  tools: string[];
}
