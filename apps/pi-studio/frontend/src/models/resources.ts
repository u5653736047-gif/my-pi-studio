export interface ResourceSettings {
  version: number;
  skillsEnabled: boolean;
  agentsFilesEnabled: boolean;
  disabledSkills: string[];
  skillPaths: string[];
}

export interface SkillResource {
  name: string;
  description: string;
  filePath: string;
  baseDir: string;
  source: string;
  scope: string;
  disableModelInvocation: boolean;
}

export interface ContextFileResource {
  path: string;
  bytes: number;
}

export interface ResourceDiagnostic {
  type: string;
  message: string;
  path: string;
}

export interface ResourceSnapshot {
  projectTrusted: boolean;
  skillsEnabled: boolean;
  agentsFilesEnabled: boolean;
  skills: SkillResource[];
  contextFiles: ContextFileResource[];
  diagnostics: ResourceDiagnostic[];
  tools: string[];
  skillPaths: string[];
  disabledSkills: string[];
}

export interface ProjectTrustInfo {
  projectPath: string;
  required: boolean;
  decision: "trusted" | "untrusted" | "none" | string;
  matchedPath: string;
}
