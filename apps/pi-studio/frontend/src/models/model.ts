export interface ProviderModel {
  id: string;
  name: string;
  reasoning: boolean;
  thinkingLevels: string[];
}

export interface ModelProvider {
  id: string;
  name: string;
  models: ProviderModel[];
}

export interface ModelSelection {
  providerId: string;
  modelId: string;
  thinkingLevel: string;
}
