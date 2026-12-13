import { accessSync, constants } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { dirname, join, win32 } from "node:path";
import { StringDecoder } from "node:string_decoder";
import quickjsWasmPath from "quickjs-wasi/quickjs.wasm";
import {
  createAgentSession,
  createBashToolDefinition,
  createCodemodeExtension,
  createLocalPowerShellOperations,
  createPowerShellToolDefinition,
  createToolSearchExtension,
  getShellConfig,
  hasTrustRequiringProjectResources,
  ProjectTrustStore,
  type BashOperations,
  type PowerShellOperations,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { setEmbeddedQuickJSWasmPath } from "../../node_modules/@earendil-works/pi-coding-agent/dist/config.js";
import { clearConfigValueCache } from "../../node_modules/@earendil-works/pi-coding-agent/dist/core/resolve-config-value.js";
import { createLocalShellOperations } from "../../node_modules/@earendil-works/pi-coding-agent/dist/core/tools/bash.js";
import { POWERSHELL_ARGS } from "../../node_modules/@earendil-works/pi-coding-agent/dist/utils/shell.js";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai";

setEmbeddedQuickJSWasmPath(quickjsWasmPath);

type Command = {
  id?: string;
  type?: string;
  sessionId?: string;
  cwd?: string;
  agentDir?: string;
  agentConfigDir?: string;
  authPath?: string;
  modelsPath?: string;
  sessionFile?: string;
  message?: string;
  images?: PromptImageInput[];
  name?: string;
  providerId?: string;
  modelId?: string;
  thinkingLevel?: string;
  tools?: unknown;
  loginId?: string;
  promptId?: string;
  value?: string;
  settings?: unknown;
  terminal?: unknown;
  targetAgentDir?: string;
  targetCwd?: string;
  entryId?: string;
  messageTimestamp?: number;
  projectTrusted?: boolean;
  skillsEnabled?: boolean;
  agentsFilesEnabled?: boolean;
  disabledSkills?: string[];
  skillPaths?: string[];
  trusted?: boolean | null;
};

/** One image the user pasted, as the Go backend stored it. */
type PromptImageInput = {
  type?: string;
  data?: string;
  mimeType?: string;
};

type TerminalSettings = {
  defaultTool: "none" | "bash" | "powershell";
  bashPath: string;
  powerShellPath: string;
};

type ResourceConfig = {
  projectTrusted: boolean;
  skillsEnabled: boolean;
  agentsFilesEnabled: boolean;
  disabledSkills: Set<string>;
  skillPaths: string[];
};

type HostedSession = {
  session: any;
  sessionManager: any;
  settingsManager: any;
  resourceLoader: any;
  resourceSettingsManager: any;
  resourceConfig: ResourceConfig;
  unsubscribe: (() => void) | undefined;
  activePrompt: Promise<void> | undefined;
  activeCompaction: Promise<void> | undefined;
  lastDisplayName: string;
  usesFaux: boolean;
  tools: string[];
  cwd: string;
  agentDir: string;
};

type SessionStatsSnapshot = {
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
};

const FAUX_FINAL_TEXT = "Pi Studio 框架运行成功。";
const FAUX_THINKING_TEXT = "我需要先查看项目目录。";
const FAUX_TOKENS_PER_SECOND = 80;
const DEFAULT_SESSION_TOOLS = ["read", "bash", "edit", "write"];
const SUPPORTED_TOOLS = new Set([
  "read",
  "bash",
  "powershell",
  "edit",
  "write",
  "grep",
  "find",
  "ls",
  "codemode",
  "tool_search",
]);

const sessions = new Map<string, HostedSession>();
const thinkingClocks = new Map<string, { startedAt: number; lastDeltaAt?: number }>();

let runtimePromise: Promise<any> | undefined;
let faux: ReturnType<typeof fauxProvider> | undefined;

type AuthLoginState = {
  controller: AbortController;
  providerId: string;
  cancelled: boolean;
};

type PendingPrompt = {
  loginId: string;
  resolve: (value: string) => void;
  reject: (error: Error) => void;
};

let promptSequence = 0;
const activeLogins = new Map<string, AuthLoginState>();
const pendingPrompts = new Map<string, PendingPrompt>();

function sanitize(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function") return `[function ${value.name || "anonymous"}]`;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }
  if (typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (Array.isArray(value)) {
    const result = value.map((item) => sanitize(item, seen));
    seen.delete(value);
    return result;
  }
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === undefined) continue;
    result[key] = sanitize(entry, seen);
  }
  seen.delete(value);
  return result;
}

function send(record: Record<string, unknown>) {
  process.stdout.write(`${JSON.stringify(sanitize(record))}\n`);
}

function respond(id: string | undefined, success: boolean, data?: unknown, error?: unknown) {
  send({
    type: "response",
    id: id ?? "",
    success,
    ...(success ? { data } : { error: error instanceof Error ? error.message : String(error) }),
  });
}

function hostEvent(name: string, data?: unknown, sessionId?: string) {
  send({ type: "host_event", name, data, ...(sessionId ? { sessionId } : {}) });
}

function monotonicNowMs() {
  return typeof performance === "undefined" ? Date.now() : performance.now();
}

function thinkingClockKey(sessionId: string, event: any, assistantMessageEvent: any): string {
  const messageTime = event.message?.timestamp ?? assistantMessageEvent.partial?.timestamp ?? "unknown";
  const contentIndex = assistantMessageEvent.contentIndex ?? 0;
  return `${sessionId}:${messageTime}:${contentIndex}`;
}

function clearThinkingClocks(sessionId: string): void {
  for (const key of thinkingClocks.keys()) {
    if (key.startsWith(`${sessionId}:`)) thinkingClocks.delete(key);
  }
}

function wireSessionEvent(event: any, sessionId: string) {
  if (event?.type === "agent_end" || event?.type === "agent_settled") clearThinkingClocks(sessionId);
  if (event?.type !== "message_update") return event;
  const assistantMessageEvent = { ...(event.assistantMessageEvent ?? {}) };
  if (
    assistantMessageEvent.type === "thinking_start"
    || assistantMessageEvent.type === "thinking_delta"
    || assistantMessageEvent.type === "thinking_end"
  ) {
    const key = thinkingClockKey(sessionId, event, assistantMessageEvent);
    if (assistantMessageEvent.type === "thinking_start") {
      thinkingClocks.set(key, { startedAt: monotonicNowMs() });
    } else if (assistantMessageEvent.type === "thinking_delta") {
      const now = monotonicNowMs();
      const clock = thinkingClocks.get(key) ?? { startedAt: now };
      clock.lastDeltaAt = now;
      thinkingClocks.set(key, clock);
    } else {
      const clock = thinkingClocks.get(key);
      if (clock) {
        const endedAt = clock.lastDeltaAt ?? monotonicNowMs();
        assistantMessageEvent.thinkingDurationMs = Math.max(0, Math.round(endedAt - clock.startedAt));
        thinkingClocks.delete(key);
      }
    }
  }
  if (assistantMessageEvent.type === "toolcall_start") {
    const contentIndex = assistantMessageEvent.contentIndex;
    const partialContent = assistantMessageEvent.partial?.content;
    const toolCall = Array.isArray(partialContent) ? partialContent[contentIndex] : undefined;
    if (toolCall?.type === "toolCall") {
      assistantMessageEvent.id = toolCall.id;
      assistantMessageEvent.toolName = toolCall.name;
    }
  }
  delete assistantMessageEvent.partial;
  const { message, ...rest } = event;
  return { ...rest, usage: message?.usage, assistantMessageEvent };
}

function runtimeName() {
  return process.versions.bun ? "bun" : "node";
}

const thinkingLevels = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

function normalizeThinkingLevel(value: string | undefined): string {
  const level = value?.trim();
  return level && thinkingLevels.has(level) ? level : "medium";
}

function resolveSessionTools(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [...DEFAULT_SESSION_TOOLS];
  if (!Array.isArray(raw)) throw new Error("tools must be an array");
  const seen = new Set<string>();
  const resolved: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") throw new Error(`Unsupported tool: ${String(item)}`);
    const name = item.trim();
    if (!SUPPORTED_TOOLS.has(name)) throw new Error(`Unsupported tool: ${item}`);
    if (seen.has(name)) continue;
    seen.add(name);
    resolved.push(name);
  }
  if (resolved.length === 0) throw new Error("tools must contain at least one tool");
  return resolved;
}

const DEFAULT_RESOURCE_CONFIG: ResourceConfig = {
  projectTrusted: false,
  skillsEnabled: true,
  agentsFilesEnabled: true,
  disabledSkills: new Set<string>(),
  skillPaths: [],
};

function normalizedStringList(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${field} must be an array`);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") throw new Error(`${field} must contain strings`);
    const text = item.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result;
}

function booleanSetting(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new Error(`${field} must be a boolean`);
  return value;
}

function parseResourceConfig(command: Command, base: ResourceConfig = DEFAULT_RESOURCE_CONFIG): ResourceConfig {
  return {
    projectTrusted: booleanSetting(command.projectTrusted, "projectTrusted", base.projectTrusted),
    skillsEnabled: booleanSetting(command.skillsEnabled, "skillsEnabled", base.skillsEnabled),
    agentsFilesEnabled: booleanSetting(command.agentsFilesEnabled, "agentsFilesEnabled", base.agentsFilesEnabled),
    disabledSkills: new Set(command.disabledSkills === undefined ? base.disabledSkills : normalizedStringList(command.disabledSkills, "disabledSkills")),
    skillPaths: command.skillPaths === undefined ? [...base.skillPaths] : normalizedStringList(command.skillPaths, "skillPaths"),
  };
}

function createStudioResourceLoader(command: Command, config: ResourceConfig) {
  if (!command.cwd) throw new Error("resources require cwd");
  if (!command.agentConfigDir) throw new Error("resources require agentConfigDir");
  const settingsManager = SettingsManager.inMemory(
    { cacheWarming: "off" },
    { projectTrusted: config.projectTrusted },
  );
  const loader = new DefaultResourceLoader({
    cwd: command.cwd,
    agentDir: command.agentConfigDir,
    settingsManager,
    packageCommandOutput: "capture",
    noExtensions: true,
    noSkills: false,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: false,
    extensionFactories: [
      createCodemodeExtension(),
      createToolSearchExtension(),
    ],
    additionalSkillPaths: [...config.skillPaths],
    systemPromptOverride: () => undefined,
    appendSystemPromptOverride: () => [],
    skillsOverride: (base) => {
      if (!config.skillsEnabled) return { skills: [], diagnostics: base.diagnostics };
      return {
        skills: base.skills.filter((skill) => !config.disabledSkills.has(skill.name)),
        diagnostics: base.diagnostics,
      };
    },
    agentsFilesOverride: (base) => (config.agentsFilesEnabled ? base : { agentsFiles: [] }),
  });
  return { loader, settingsManager };
}

function mapSkill(skill: any) {
  return {
    name: skill.name,
    description: skill.description,
    filePath: skill.filePath,
    baseDir: skill.baseDir,
    source: skill.sourceInfo?.source ?? "",
    scope: skill.sourceInfo?.scope ?? "",
    disableModelInvocation: skill.disableModelInvocation === true,
  };
}

function mapContextFile(file: any) {
  return {
    path: file.path,
    bytes: Buffer.byteLength(file.content, "utf8"),
  };
}

function mapDiagnostic(diagnostic: any) {
  return {
    type: diagnostic.type ?? "",
    message: diagnostic.message ?? "",
    path: diagnostic.path ?? "",
  };
}

function snapshotFromLoader(loader: any, config: ResourceConfig) {
  const skillsResult = loader.getSkills();
  const agentsFilesResult = loader.getAgentsFiles();
  return {
    projectTrusted: config.projectTrusted,
    skillsEnabled: config.skillsEnabled,
    agentsFilesEnabled: config.agentsFilesEnabled,
    skills: skillsResult.skills.map(mapSkill),
    contextFiles: agentsFilesResult.agentsFiles.map(mapContextFile),
    diagnostics: skillsResult.diagnostics.map(mapDiagnostic),
    tools: [],
    skillPaths: [...config.skillPaths],
    disabledSkills: [...config.disabledSkills],
  };
}

function resourceSnapshot(hosted: HostedSession) {
  return {
    ...snapshotFromLoader(hosted.resourceLoader, hosted.resourceConfig),
    tools: hosted.session.getActiveToolNames?.() ?? [...hosted.tools],
  };
}

async function listResources(command: Command) {
  const sessionId = command.sessionId?.trim();
  if (sessionId) {
    const hosted = sessions.get(sessionId);
    if (hosted) return resourceSnapshot(hosted);
  }
  const config = parseResourceConfig(command);
  const { loader } = createStudioResourceLoader(command, config);
  await loader.reload();
  return snapshotFromLoader(loader, config);
}

async function reloadResources(command: Command) {
  const hosted = requireHostedSession(command);
  const next = parseResourceConfig(command, hosted.resourceConfig);
  const config = hosted.resourceConfig;
  config.projectTrusted = next.projectTrusted;
  config.skillsEnabled = next.skillsEnabled;
  config.agentsFilesEnabled = next.agentsFilesEnabled;
  config.disabledSkills = next.disabledSkills;
  config.skillPaths = next.skillPaths;
  hosted.resourceSettingsManager.setProjectTrusted(config.projectTrusted);
  await hosted.session.reload();
  publishSessionStats(requireSessionId(command), hosted);
  return resourceSnapshot(hosted);
}

function projectTrustInfo(command: Command) {
  if (!command.cwd) throw new Error("trust_get requires cwd");
  if (!command.agentConfigDir) throw new Error("trust_get requires agentConfigDir");
  const required = hasTrustRequiringProjectResources(command.cwd);
  const store = new ProjectTrustStore(command.agentConfigDir);
  const entry = store.getEntry(command.cwd);
  return {
    projectPath: command.cwd,
    required,
    decision: entry ? (entry.decision ? "trusted" : "untrusted") : "none",
    matchedPath: entry?.path ?? "",
  };
}

function setProjectTrust(command: Command) {
  if (!command.cwd) throw new Error("trust_set requires cwd");
  if (!command.agentConfigDir) throw new Error("trust_set requires agentConfigDir");
  if (command.trusted !== true && command.trusted !== false) throw new Error("trust_set requires trusted boolean");
  const store = new ProjectTrustStore(command.agentConfigDir);
  store.set(command.cwd, command.trusted);
  return projectTrustInfo(command);
}

let terminalSettings: TerminalSettings = { defaultTool: "none", bashPath: "", powerShellPath: "" };

function parseTerminalPathSetting(value: unknown, field: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (!win32.isAbsolute(trimmed)) throw new Error(`${field} must be an absolute path`);
  return trimmed;
}

function parseTerminalSettings(raw: unknown): TerminalSettings {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("terminal_config requires a settings object");
  }
  const record = raw as Record<string, unknown>;
  const defaultTool = record.defaultTool;
  if (defaultTool !== "none" && defaultTool !== "bash" && defaultTool !== "powershell") {
    throw new Error(`Unsupported default terminal tool: ${String(defaultTool)}`);
  }
  return {
    defaultTool,
    bashPath: parseTerminalPathSetting(record.bashPath, "bashPath"),
    powerShellPath: parseTerminalPathSetting(record.powerShellPath, "powerShellPath"),
  };
}

function applyTerminalSettings(raw: unknown) {
  terminalSettings = parseTerminalSettings(raw);
  return { applied: true };
}

function applyTerminalConfig(command: Command) {
  return applyTerminalSettings(command.settings);
}

// 下面两个常量复制自 pi-coding-agent 的 dist/core/tools/powershell.js。
// SDK 不支持自定义 PowerShell 路径。自定义路径必须重复这层 shell 包装。
const POWERSHELL_UTF8_OUTPUT_PREFIX = "try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch {}\n";
const WINDOWS_POWERSHELL_EXIT_SUFFIX = '\n;\nif ($?) { exit 0 }\nif (($LASTEXITCODE -eq 0) -and ("$($Error[0].FullyQualifiedErrorId)" -like "NativeCommandError*")) { exit 0 }\nexit 1';

const localPowerShellOperations = createLocalPowerShellOperations();

function shellPathExists(path: string): boolean {
  try {
    accessSync(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

type PiShellSettings = {
  getShellPath(): string | undefined;
  getShellCommandPrefix(): string | undefined;
};

function createStudioBashOperations(readSettings: () => TerminalSettings, shellSettings: PiShellSettings): BashOperations {
  const operations = createLocalShellOperations(
    "bash",
    () => getShellConfig(readSettings().bashPath || shellSettings.getShellPath() || undefined),
  );
  return {
    exec: async (command, cwd, options) => {
      const prefix = shellSettings.getShellCommandPrefix();
      return operations.exec(prefix ? `${prefix}
${command}` : command, cwd, options);
    },
  };
}

function createStudioPowerShellOperations(readSettings: () => TerminalSettings): PowerShellOperations {
  return {
    exec: async (command, cwd, options) => {
      const customPath = readSettings().powerShellPath;
      if (!customPath) {
        return localPowerShellOperations.exec(command, cwd, options);
      }
      if (!shellPathExists(customPath)) {
        throw new Error(`Custom PowerShell path not found: ${customPath}`);
      }
      const shellConfig = { shell: customPath, args: [...POWERSHELL_ARGS] };
      const suffix = win32.basename(customPath).toLowerCase() === "powershell.exe" && !command.endsWith("`")
        ? WINDOWS_POWERSHELL_EXIT_SUFFIX
        : "";
      return createLocalShellOperations("PowerShell", () => shellConfig).exec(
        `${POWERSHELL_UTF8_OUTPUT_PREFIX}${command}${suffix}`,
        cwd,
        options,
      );
    },
  };
}

function contextToolNames(context: any): Set<string> {
  const names = new Set<string>();
  const messages = Array.isArray(context?.messages) ? context.messages : [];
  for (const message of messages) {
    if (message?.role !== "system") continue;
    if (Array.isArray(message.toolsAdded)) {
      for (const tool of message.toolsAdded) {
        if (typeof tool?.name === "string" && tool.name) names.add(tool.name);
      }
    }
    if (Array.isArray(message.toolsRemoved)) {
      for (const tool of message.toolsRemoved) {
        if (typeof tool?.name === "string" && tool.name) names.delete(tool.name);
      }
    }
  }
  return names;
}

function selectFauxToolCall(activeTools: ReadonlySet<string>) {
  if (activeTools.has("codemode")) {
    const code = activeTools.has("ls")
      ? 'const entries = await tools.ls({ path: "." }); return entries || "codemode ok";'
      : 'return "codemode ok";';
    return fauxToolCall("codemode", { code });
  }
  if (activeTools.has("bash")) {
    return fauxToolCall("bash", { command: "echo pi-studio" });
  }
  if (activeTools.has("powershell")) {
    return fauxToolCall("powershell", { command: "echo pi-studio" });
  }
  if (activeTools.has("ls")) {
    return fauxToolCall("ls", { path: "." });
  }
  if (activeTools.has("tool_search")) {
    return fauxToolCall("tool_search", { query: "file" });
  }
  return undefined;
}

async function getRuntime(command: Command) {
  if (runtimePromise) return runtimePromise;
  const configDir = command.agentConfigDir ?? (command.authPath ? dirname(command.authPath) : undefined);
  const authPath = command.authPath ?? (configDir ? join(configDir, "auth.json") : undefined);
  if (!authPath) throw new Error("command requires authPath");
  const modelsPath = command.modelsPath ?? (configDir ? join(configDir, "models.json") : undefined);
  runtimePromise = (async () => {
    const runtime = await ModelRuntime.create({
      authPath,
      modelsPath,
      refreshOnCreate: false,
    });
    faux = fauxProvider({
      tokensPerSecond: FAUX_TOKENS_PER_SECOND,
      models: [
        {
          id: "faux-1",
          name: "Faux Test Model",
          reasoning: true,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 128000,
          maxTokens: 16384,
        },
      ],
    });
    runtime.registerNativeProvider(faux.provider);
    return runtime;
  })();
  runtimePromise.catch(() => {
    runtimePromise = undefined;
  });
  return runtimePromise;
}

async function findAvailableModel(runtime: any, providerId: string, modelId: string) {
  const auth = await runtime.checkAuth(providerId);
  if (!auth) throw new Error(`Provider is not configured: ${providerId}`);
  const models = await runtime.getAvailable(providerId);
  const model = models.find((item: any) => item.id === modelId);
  if (!model) throw new Error(`Unknown or unavailable model: ${providerId}/${modelId}`);
  return model;
}

function usesFauxModelSelection(command: Command): boolean {
  if (!command.providerId && !command.modelId) return true;
  if (!faux) return false;
  const model = faux.getModel();
  return command.providerId === model.provider && command.modelId === model.id;
}

async function targetModel(command: Command) {
  const runtime = await getRuntime(command);
  if (!faux) throw new Error("faux provider is not registered");
  if (usesFauxModelSelection(command)) {
    return { model: faux.getModel(), usesFaux: true };
  }
  if (command.providerId || command.modelId) {
    if (!command.providerId || !command.modelId) {
      throw new Error("model selection requires providerId and modelId together");
    }
    return { model: await findAvailableModel(runtime, command.providerId, command.modelId), usesFaux: false };
  }
  throw new Error("model selection requires providerId and modelId together");
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block: any) => block?.type === "text")
    .map((block: any) => (typeof block.text === "string" ? block.text : ""))
    .join(" ");
}

function firstUserMessageText(hosted: HostedSession): string {
  if (!hosted.sessionManager) return "";
  for (const entry of hosted.sessionManager.getEntries()) {
    if (entry?.type !== "message" || entry.message?.role !== "user") continue;
    const text = messageText(entry.message.content).trim();
    if (text) return text;
  }
  return "";
}

function currentSessionDisplayName(hosted: HostedSession, fallbackUserMessage = ""): string {
  const explicitName = typeof hosted.session?.sessionName === "string" ? hosted.session.sessionName.trim() : "";
  if (explicitName) return explicitName;
  return firstUserMessageText(hosted) || fallbackUserMessage.trim();
}

function publishSessionDisplayName(sessionId: string, hosted: HostedSession, fallbackUserMessage = ""): void {
  const name = currentSessionDisplayName(hosted, fallbackUserMessage);
  if (name === hosted.lastDisplayName) return;
  hosted.lastDisplayName = name;
  hostEvent("session_display_name", { name }, sessionId);
}

function syncSessionDisplayName(hosted: HostedSession, command: Command): void {
  const requestedName = command.name?.trim();
  if (!requestedName) return;
  if (currentSessionDisplayName(hosted) === requestedName) return;
  hosted.session.setSessionName(requestedName);
}

async function renameSession(command: Command) {
  const sessionId = requireSessionId(command);
  const name = command.name?.replace(/[\r\n]+/g, " ").trim();
  if (!name) throw new Error("rename_session requires a non-empty name");
  const hosted = sessions.get(sessionId);
  if (hosted) {
    if (currentSessionDisplayName(hosted) !== name) hosted.session.setSessionName(name);
    return { renamed: true, deferred: false };
  }
  const sessionFile = command.sessionFile?.trim();
  if (!sessionFile) return { renamed: false, deferred: true };
  const sourceStat = await stat(sessionFile).catch(() => undefined);
  if (!sourceStat?.isFile()) return { renamed: false, deferred: true };
  if (!command.agentDir || !command.cwd) throw new Error("rename_session requires agentDir and cwd");
  const manager = SessionManager.open(sessionFile, join(command.agentDir, "sessions"), command.cwd);
  if (manager.getSessionName() !== name) manager.appendSessionInfo(name);
  return { renamed: true, deferred: false };
}

function publishAssistantMessagePersisted(sessionId: string, hosted: HostedSession, message: any): void {
  if (message?.role !== "assistant") return;
  const timestamp = typeof message.timestamp === "number" && Number.isFinite(message.timestamp)
    ? message.timestamp
    : undefined;
  queueMicrotask(() => {
    try {
      const entries = hosted.sessionManager?.getEntries?.() ?? [];
      let persisted: any;
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index];
        if (entry?.type === "message" && entry.message === message) {
          persisted = entry;
          break;
        }
      }
      if (!persisted && timestamp !== undefined) {
        for (let index = entries.length - 1; index >= 0; index -= 1) {
          const entry = entries[index];
          if (
            entry?.type === "message"
            && entry.message?.role === "assistant"
            && entry.message.timestamp === timestamp
          ) {
            persisted = entry;
            break;
          }
        }
      }
      if (!persisted?.id) return;
      hostEvent("message_persisted", {
        entryId: persisted.id,
        role: "assistant",
        ...(timestamp !== undefined ? { timestamp } : {}),
      }, sessionId);
    } catch (error) {
      console.error(error);
    }
  });
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function nullableFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function averageOutputTokensPerSecond(hosted: HostedSession): number | null {
  let outputTokens = 0;
  let durationMs = 0;
  let measured = false;
  for (const entry of hosted.sessionManager.getEntries()) {
    if (entry?.type !== "message" || entry.message?.role !== "assistant") continue;
    const duration = entry.message.durationMs;
    const output = entry.message.usage?.output;
    if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) continue;
    if (typeof output !== "number" || !Number.isFinite(output) || output < 0) continue;
    outputTokens += output;
    durationMs += duration;
    measured = true;
  }
  if (!measured || durationMs <= 0 || !Number.isFinite(durationMs) || !Number.isFinite(outputTokens)) return null;
  return outputTokens / (durationMs / 1000);
}

function sessionStatsSnapshot(hosted: HostedSession): SessionStatsSnapshot {
  const stats = hosted.session.getSessionStats();
  const tokens = {
    input: finiteNumber(stats?.tokens?.input),
    output: finiteNumber(stats?.tokens?.output),
    cacheRead: finiteNumber(stats?.tokens?.cacheRead),
    cacheWrite: finiteNumber(stats?.tokens?.cacheWrite),
    total: finiteNumber(stats?.tokens?.total),
  };
  const cacheDenominator = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  const contextUsage = stats?.contextUsage;
  return {
    context: {
      tokens: nullableFiniteNumber(contextUsage?.tokens),
      window: finiteNumber(contextUsage?.contextWindow),
      percent: nullableFiniteNumber(contextUsage?.percent),
    },
    tokens,
    cacheHitRatePercent: cacheDenominator > 0 ? (tokens.cacheRead / cacheDenominator) * 100 : null,
    averageOutputTokensPerSecond: averageOutputTokensPerSecond(hosted),
  };
}

function publishSessionStats(sessionId: string, hosted: HostedSession, deferred = false): void {
  const publish = () => {
    try {
      hostEvent("session_stats", sessionStatsSnapshot(hosted), sessionId);
    } catch (error) {
      console.error(error);
    }
  };
  if (deferred) {
    queueMicrotask(publish);
    return;
  }
  publish();
}

function requireSessionId(command: Command): string {
  const sessionId = command.sessionId?.trim();
  if (!sessionId) throw new Error("command requires sessionId");
  return sessionId;
}

function requireHostedSession(command: Command): HostedSession {
  const sessionId = requireSessionId(command);
  const hosted = sessions.get(sessionId);
  if (!hosted) throw new Error("Session does not exist");
  return hosted;
}

function describeSession(sessionId: string, hosted: HostedSession, command: Command) {
  const model = hosted.session.model;
  return {
    cwd: hosted.cwd,
    agentDir: hosted.agentDir,
    runtime: runtimeName(),
    runtimeVersion: process.version,
    sessionId: hosted.session.sessionId,
    sessionFile: hosted.session.sessionFile,
    displayName: currentSessionDisplayName(hosted),
    model: model ? `${model.provider}/${model.id}` : "",
    providerId: model?.provider ?? "",
    modelId: model?.id ?? "",
    thinkingLevel: hosted.session.thinkingLevel ?? normalizeThinkingLevel(command.thinkingLevel),
    tools: hosted.session.getActiveToolNames?.() ?? [...hosted.tools],
  };
}

async function reconcileModel(sessionId: string, hosted: HostedSession, command: Command): Promise<void> {
  const thinkingLevel = normalizeThinkingLevel(command.thinkingLevel);
  const wantsFaux = usesFauxModelSelection(command);
  const current = hosted.session.model;
  if (!wantsFaux) {
    if (current?.provider === command.providerId && current?.id === command.modelId && hosted.session.thinkingLevel === thinkingLevel) {
      return;
    }
  } else if (hosted.usesFaux && hosted.session.thinkingLevel === thinkingLevel) {
    return;
  }
  const { model, usesFaux } = await targetModel(command);
  if (current?.provider !== model.provider || current?.id !== model.id) {
    await hosted.session.setModel(model);
  }
  hosted.session.setThinkingLevel(thinkingLevel);
  hosted.usesFaux = usesFaux;
}

async function ensureSession(command: Command) {
  if (command.terminal !== undefined) {
    applyTerminalSettings(command.terminal);
  }
  const sessionId = requireSessionId(command);
  const existing = sessions.get(sessionId);
  if (existing) {
    await reconcileModel(sessionId, existing, command);
    syncSessionDisplayName(existing, command);
    return describeSession(sessionId, existing, command);
  }

  if (!command.cwd) throw new Error("ensure requires cwd");
  if (!command.agentDir) throw new Error("ensure requires agentDir");

  const cwdStat = await stat(command.cwd).catch(() => undefined);
  if (!cwdStat?.isDirectory()) throw new Error(`cwd is not a directory: ${command.cwd}`);
  await mkdir(command.agentDir, { recursive: true });

  const { model, usesFaux } = await targetModel(command);
  const thinkingLevel = normalizeThinkingLevel(command.thinkingLevel);
  const tools = resolveSessionTools(command.tools);

  if (!command.agentConfigDir) throw new Error("ensure requires agentConfigDir");
  const settingsManager = SettingsManager.create(command.cwd, command.agentConfigDir, {
    projectTrusted: false,
  });
  settingsManager.applyOverrides({
    cacheWarming: "off",
  });

  const resourceConfig = parseResourceConfig(command);
  const { loader: resourceLoader, settingsManager: resourceSettingsManager } = createStudioResourceLoader(command, resourceConfig);
  await resourceLoader.reload();

  const sessionDir = join(command.agentDir, "sessions");
  const manager = command.sessionFile
    ? SessionManager.open(command.sessionFile, sessionDir, command.cwd)
    : SessionManager.create(command.cwd, sessionDir);
  const result = await createAgentSession({
    cwd: command.cwd,
    model,
    modelRuntime: await getRuntime(command),
    settingsManager,
    sessionManager: manager,
    resourceLoader,
    tools,
    thinkingLevel,
    customTools: [
      createBashToolDefinition(command.cwd, {
        operations: createStudioBashOperations(() => terminalSettings, settingsManager),
      }),
      createPowerShellToolDefinition(command.cwd, { operations: createStudioPowerShellOperations(() => terminalSettings) }),
    ],
  });

  const hosted: HostedSession = {
    session: result.session,
    sessionManager: manager,
    settingsManager,
    resourceLoader,
    resourceSettingsManager,
    resourceConfig,
    unsubscribe: undefined,
    activePrompt: undefined,
    activeCompaction: undefined,
    lastDisplayName: "",
    usesFaux,
    tools,
    cwd: command.cwd,
    agentDir: command.agentDir,
  };
  hosted.unsubscribe = result.session.subscribe((event: any) => {
    send({ type: "event", sessionId, event: wireSessionEvent(event, sessionId) });
    if (event?.type === "session_info_changed") {
      publishSessionDisplayName(sessionId, hosted);
    }
    if (event?.type === "message_end" && event.message?.role === "user") {
      publishSessionDisplayName(sessionId, hosted, messageText(event.message.content));
    }
    if (event?.type === "message_end" && event.message?.role === "assistant") {
      publishAssistantMessagePersisted(sessionId, hosted, event.message);
    }
    if (event?.type === "message_end" || event?.type === "compaction_end") {
      publishSessionStats(sessionId, hosted, true);
    }
  });
  sessions.set(sessionId, hosted);

  syncSessionDisplayName(hosted, command);
  publishSessionDisplayName(sessionId, hosted);
  publishSessionStats(sessionId, hosted);

  return describeSession(sessionId, hosted, command);
}

/** Image blocks a prompt carries, or undefined when it carries none. */
function promptImages(command: Command): { type: "image"; data: string; mimeType: string }[] | undefined {
  const items = Array.isArray(command.images) ? command.images : [];
  const images = items
    .map((item) => ({
      type: "image" as const,
      data: String(item?.data ?? "").trim(),
      mimeType: String(item?.mimeType ?? "").trim().toLowerCase(),
    }))
    .filter((item) => item.data.length > 0 && item.mimeType.length > 0);
  return images.length > 0 ? images : undefined;
}

async function startPrompt(command: Command) {
  const sessionId = requireSessionId(command);
  const hosted = requireHostedSession(command);
  if (hosted.activePrompt) throw new Error("A prompt is already active");
  const message = command.message ?? "请完成测试。";

  if (hosted.usesFaux && faux) {
    const activeTools = new Set<string>(hosted.session.getActiveToolNames?.() ?? hosted.tools);
    const initialCall = selectFauxToolCall(activeTools);
    if (initialCall) {
      const step = () => (context: any) => {
        const last = context?.messages?.at(-1);
        if (last?.role === "toolResult") {
          return fauxAssistantMessage([fauxText(FAUX_FINAL_TEXT)]);
        }
        const available = contextToolNames(context);
        const nextCall = selectFauxToolCall(available);
        if (!nextCall) {
          return fauxAssistantMessage([fauxThinking(FAUX_THINKING_TEXT), fauxText(FAUX_FINAL_TEXT)]);
        }
        return fauxAssistantMessage([
          fauxThinking(FAUX_THINKING_TEXT),
          nextCall,
        ]);
      };
      faux.appendResponses([step(), step()]);
    } else {
      faux.appendResponses([
        () => fauxAssistantMessage([fauxThinking(FAUX_THINKING_TEXT), fauxText(FAUX_FINAL_TEXT)]),
      ]);
    }
  }

  hosted.activePrompt = (async () => {
    try {
      await hosted.session.prompt(message, { images: promptImages(command) });
      hostEvent("prompt_done", { success: true }, sessionId);
    } catch (error) {
      hostEvent("prompt_done", {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      }, sessionId);
    } finally {
      hosted.activePrompt = undefined;
    }
  })();

  return { disposition: "started" };
}

async function startCompaction(command: Command) {
  const sessionId = requireSessionId(command);
  const hosted = requireHostedSession(command);
  if (hosted.activeCompaction) throw new Error("A compaction is already active");

  hosted.activeCompaction = (async () => {
    try {
      await hosted.session.compact();
      hostEvent("compact_done", { success: true }, sessionId);
    } catch (error) {
      hostEvent("compact_done", {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      }, sessionId);
    } finally {
      hosted.activeCompaction = undefined;
    }
  })();

  return { disposition: "started" };
}

async function setSessionModel(command: Command) {
  const sessionId = requireSessionId(command);
  if (!command.providerId) throw new Error("set_model requires providerId");
  if (!command.modelId) throw new Error("set_model requires modelId");

  const hosted = sessions.get(sessionId);
  if (!hosted) {
    return {
      model: `${command.providerId}/${command.modelId}`,
      providerId: command.providerId,
      modelId: command.modelId,
      thinkingLevel: normalizeThinkingLevel(command.thinkingLevel),
    };
  }

  await reconcileModel(sessionId, hosted, command);
  publishSessionStats(sessionId, hosted);
  return describeSession(sessionId, hosted, command);
}

function resolveForkLeafId(manager: any, command: Command): string {
  const entryId = command.entryId?.trim();
  const hasTimestamp = typeof command.messageTimestamp === "number" && Number.isFinite(command.messageTimestamp) && command.messageTimestamp !== 0;
  if (entryId) {
    const entry = manager.getEntry(entryId);
    if (entry) {
      if (entry.type !== "message" || entry.message?.role !== "assistant") {
        throw new Error(`Entry is not an assistant message: ${entryId}`);
      }
      return entryId;
    }
    if (!hasTimestamp) throw new Error(`Assistant message entry not found: ${entryId}`);
  }
  if (hasTimestamp) {
    const entries = manager.getEntries();
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (
        entry?.type === "message"
        && entry.message?.role === "assistant"
        && entry.message.timestamp === command.messageTimestamp
      ) {
        if (!entry.id) break;
        return entry.id;
      }
    }
    throw new Error(`Assistant message timestamp not found: ${command.messageTimestamp}`);
  }
  const leafId = manager.getLeafId();
  if (!leafId) throw new Error("Session has no entries to fork");
  return leafId;
}

async function forkSession(command: Command) {
  const sourceFile = command.sessionFile?.trim();
  if (!sourceFile) throw new Error("fork_session requires sessionFile");
  const targetAgentDir = command.targetAgentDir?.trim();
  if (!targetAgentDir) throw new Error("fork_session requires targetAgentDir");
  const targetCwd = command.targetCwd?.trim();
  if (!targetCwd) throw new Error("fork_session requires targetCwd");

  const sourceStat = await stat(sourceFile).catch(() => undefined);
  if (!sourceStat?.isFile()) throw new Error(`source session file does not exist: ${sourceFile}`);
  const cwdStat = await stat(targetCwd).catch(() => undefined);
  if (!cwdStat?.isDirectory()) throw new Error(`target cwd is not a directory: ${targetCwd}`);
  await mkdir(targetAgentDir, { recursive: true });

  const manager = SessionManager.open(sourceFile, join(targetAgentDir, "sessions"), targetCwd);
  const leafId = resolveForkLeafId(manager, command);
  const sessionFile = manager.createBranchedSession(leafId);
  if (!sessionFile) throw new Error("fork did not create a session file");
  const name = command.name?.trim();
  if (name) manager.appendSessionInfo(name);
  return {
    sessionId: manager.getSessionId(),
    sessionFile,
    leafId,
  };
}

async function disposeOne(sessionId: string, hosted: HostedSession) {
  hosted.unsubscribe?.();
  hosted.unsubscribe = undefined;
  hosted.session.dispose();
  sessions.delete(sessionId);
  clearThinkingClocks(sessionId);
}

async function disposeAll() {
  abortAuthLogins("Host is shutting down");
  for (const [sessionId, hosted] of [...sessions]) {
    try {
      await disposeOne(sessionId, hosted);
    } catch (error) {
      console.error(error);
    }
  }
  if (runtimePromise) {
    const runtime = await runtimePromise.catch(() => undefined);
    await runtime?.settleCredentialWrites().catch(() => undefined);
  }
  return { disposed: true };
}

async function listAuthProviders(command: Command) {
  const runtime = await getRuntime(command);
  const credentials = await runtime.listCredentials();
  const credentialTypes = new Map(credentials.map((info: any) => [info.providerId, info.type]));
  const providers = [];
  for (const provider of runtime.getProviders()) {
    if (!provider.auth?.apiKey?.login) continue;
    providers.push({
      id: provider.id,
      name: provider.name,
      credentialType: credentialTypes.get(provider.id),
    });
  }
  providers.sort((a, b) => a.name.localeCompare(b.name));
  return { providers };
}

async function listConfiguredModelProviders(command: Command) {
  const runtime = await getRuntime(command);
  await runtime.refresh({ allowNetwork: false });
  const credentials = await runtime.listCredentials();
  const candidateIds = new Set<string>();
  for (const credential of credentials) candidateIds.add(credential.providerId);
  for (const provider of runtime.getProviders()) {
    const status = runtime.getProviderAuthStatus(provider.id);
    if (status?.configured || runtime.hasConfiguredAuth(provider.id)) candidateIds.add(provider.id);
  }
  const providers = [];
  for (const providerId of candidateIds) {
    const provider = runtime.getProvider(providerId);
    if (!provider?.auth?.apiKey?.login) continue;
    try {
      const auth = await runtime.checkAuth(provider.id);
      if (!auth) continue;
      const availableModels = await runtime.getAvailable(provider.id);
      const models = availableModels
        .map((model: any) => ({
          id: model.id,
          name: model.name || model.id,
          reasoning: model.reasoning === true,
          thinkingLevels: getSupportedThinkingLevels(model),
        }))
        .sort((a: any, b: any) => a.name.localeCompare(b.name));
      providers.push({
        id: provider.id,
        name: provider.name,
        models,
      });
    } catch {
      continue;
    }
  }
  providers.sort((a, b) => a.name.localeCompare(b.name));
  return { providers };
}

function requestAuthPrompt(loginId: string, providerId: string, prompt: any): Promise<string> {
  return new Promise((resolve, reject) => {
    promptSequence += 1;
    const promptId = `${loginId}-p${promptSequence}`;
    pendingPrompts.set(promptId, { loginId, resolve, reject });
    send({
      type: "auth_prompt",
      loginId,
      promptId,
      providerId,
      prompt: {
        type: prompt.type,
        message: prompt.message,
        placeholder: prompt.placeholder,
        options: prompt.options,
      },
    });
  });
}

async function startAuthLogin(command: Command) {
  const runtime = await getRuntime(command);
  const providerId = command.providerId;
  const loginId = command.loginId;
  if (!providerId) throw new Error("auth_login requires providerId");
  if (!loginId) throw new Error("auth_login requires loginId");
  const provider = runtime.getProvider(providerId);
  if (!provider) throw new Error(`Unknown provider: ${providerId}`);
  if (!provider.auth?.apiKey?.login) {
    throw new Error(`Provider does not support API key login: ${providerId}`);
  }
  if (activeLogins.has(loginId)) throw new Error(`Login already active: ${loginId}`);

  const controller = new AbortController();
  const state: AuthLoginState = { controller, providerId, cancelled: false };
  activeLogins.set(loginId, state);

  const interaction = {
    signal: controller.signal,
    prompt: (prompt: unknown) => requestAuthPrompt(loginId, providerId, prompt),
    notify: (event: unknown) => {
      hostEvent("auth_login_notice", { loginId, providerId, notice: event });
    },
  };

  void (async () => {
    try {
      await runtime.login(providerId, "api_key", interaction);
      hostEvent("auth_login_result", {
        loginId,
        providerId,
        success: true,
        cancelled: state.cancelled,
      });
    } catch (error) {
      hostEvent("auth_login_result", {
        loginId,
        providerId,
        success: false,
        cancelled: state.cancelled,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      activeLogins.delete(loginId);
    }
  })();

  return { started: true, loginId, providerId };
}

function answerAuthPrompt(command: Command) {
  if (!command.promptId) throw new Error("auth_prompt_answer requires promptId");
  const pending = pendingPrompts.get(command.promptId);
  if (!pending) throw new Error(`Unknown or already answered prompt: ${command.promptId}`);
  pendingPrompts.delete(command.promptId);
  pending.resolve(command.value ?? "");
  return { answered: true };
}

function cancelAuthLogin(command: Command) {
  if (!command.loginId) throw new Error("auth_cancel_login requires loginId");
  const state = activeLogins.get(command.loginId);
  if (!state) return { cancelled: false };
  state.cancelled = true;
  state.controller.abort();
  for (const [promptId, pending] of pendingPrompts) {
    if (pending.loginId !== command.loginId) continue;
    pendingPrompts.delete(promptId);
    pending.reject(new Error("Login cancelled"));
  }
  return { cancelled: true };
}

function abortAuthLogins(reason: string) {
  for (const state of activeLogins.values()) {
    state.cancelled = true;
    state.controller.abort();
  }
  for (const [promptId, pending] of pendingPrompts) {
    pendingPrompts.delete(promptId);
    pending.reject(new Error(reason));
  }
}

async function logoutAuthProvider(command: Command) {
  const runtime = await getRuntime(command);
  if (!command.providerId) throw new Error("auth_logout requires providerId");
  await runtime.logout(command.providerId);
  return { loggedOut: true };
}

async function reloadConfig(command: Command) {
  clearConfigValueCache();
  for (const hosted of sessions.values()) {
    await hosted.settingsManager.reload();
    hosted.settingsManager.applyOverrides({ cacheWarming: "off" });
    hosted.session.syncQueueModesFromSettings?.();
  }
  if (!runtimePromise) return { reloaded: false };
  const runtime = await runtimePromise.catch(() => undefined);
  if (!runtime) return { reloaded: false };
  await runtime.refresh({ allowNetwork: false });
  return { reloaded: true };
}

async function handleCommand(command: Command) {
  switch (command.type) {
    case "ping":
      respond(command.id, true, {
        runtime: runtimeName(),
        runtimeVersion: process.version,
        pid: process.pid,
      });
      return;
    case "ensure":
      respond(command.id, true, await ensureSession(command));
      return;
    case "prompt":
      respond(command.id, true, await startPrompt(command));
      return;
    case "compact":
      respond(command.id, true, await startCompaction(command));
      return;
    case "set_model":
      respond(command.id, true, await setSessionModel(command));
      return;
    case "resources_list":
      respond(command.id, true, await listResources(command));
      return;
    case "resources_reload":
      respond(command.id, true, await reloadResources(command));
      return;
    case "trust_get":
      respond(command.id, true, projectTrustInfo(command));
      return;
    case "trust_set":
      respond(command.id, true, setProjectTrust(command));
      return;
    case "terminal_config":
      respond(command.id, true, applyTerminalConfig(command));
      return;
    case "rename_session":
      respond(command.id, true, await renameSession(command));
      return;
    case "fork_session":
      respond(command.id, true, await forkSession(command));
      return;
    case "dispose_session": {
      const sessionId = requireSessionId(command);
      const hosted = sessions.get(sessionId);
      if (hosted?.activePrompt || hosted?.activeCompaction) {
        throw new Error("session is still active");
      }
      if (hosted) await disposeOne(sessionId, hosted);
      respond(command.id, true, { disposed: hosted !== undefined });
      return;
    }
    case "abort": {
      const hosted = requireHostedSession(command);
      await hosted.session.abort();
      respond(command.id, true, { aborted: true });
      return;
    }
    case "auth_providers":
      respond(command.id, true, await listAuthProviders(command));
      return;
    case "model_providers":
      respond(command.id, true, await listConfiguredModelProviders(command));
      return;
    case "auth_login":
      respond(command.id, true, await startAuthLogin(command));
      return;
    case "auth_prompt_answer":
      respond(command.id, true, answerAuthPrompt(command));
      return;
    case "auth_cancel_login":
      respond(command.id, true, cancelAuthLogin(command));
      return;
    case "auth_logout":
      respond(command.id, true, await logoutAuthProvider(command));
      return;
    case "reload_config":
      respond(command.id, true, await reloadConfig(command));
      return;
    case "shutdown": {
      const data = await disposeAll();
      respond(command.id, true, data);
      setTimeout(() => process.exit(0), 20);
      return;
    }
    default:
      throw new Error(`Unknown command type: ${command.type ?? "(missing)"}`);
  }
}

async function handleLine(line: string) {
  let command: Command;
  try {
    command = JSON.parse(line) as Command;
  } catch (error) {
    respond("", false, undefined, error);
    return;
  }

  try {
    await handleCommand(command);
  } catch (error) {
    respond(command.id, false, undefined, error);
  }
}

hostEvent("ready", {
  runtime: runtimeName(),
  runtimeVersion: process.version,
  pid: process.pid,
});

const decoder = new StringDecoder("utf8");
let bufferedInput = "";
let commandChain = Promise.resolve();

process.stdin.on("data", (chunk: Buffer) => {
  bufferedInput += decoder.write(chunk);
  for (;;) {
    const newline = bufferedInput.indexOf("\n");
    if (newline < 0) break;
    let line = bufferedInput.slice(0, newline);
    bufferedInput = bufferedInput.slice(newline + 1);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (!line.trim()) continue;
    commandChain = commandChain.then(() => handleLine(line)).catch((error) => {
      console.error(error);
    });
  }
});

process.on("unhandledRejection", (error) => {
  console.error(error);
});

process.on("uncaughtException", (error) => {
  console.error(error);
  process.exit(1);
});
