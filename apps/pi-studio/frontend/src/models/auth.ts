export interface AuthProvider {
  id: string;
  name: string;
  credentialType?: string;
}

export interface AuthPromptOption {
  id: string;
  label: string;
  description?: string;
}

export interface AuthPrompt {
  loginId: string;
  promptId: string;
  providerId: string;
  type: string;
  message: string;
  placeholder?: string;
  options?: AuthPromptOption[];
}

export interface AuthLoginResult {
  loginId: string;
  providerId: string;
  success: boolean;
  cancelled?: boolean;
  error?: string;
}
