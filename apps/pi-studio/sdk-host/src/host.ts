import readline from "node:readline";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai";

type Command = {
  id?: string;
  type?: string;
  cwd?: string;
  agentDir?: string;
  authPath?: string;
  sessionFile?: string;
  message?: string;
  name?: string;
  scriptedText?: string;
  tokensPerSecond?: number;
  providerId?: string;
  modelId?: string;
  thinkingLevel?: string;
  loginId?: string;
  promptId?: string;
  value?: string;
};

let session: any;
let sessionManager: any;
let sessionModelRuntime: any;
let unsubscribe: (() => void) | undefined;
let activePrompt: Promise<void> | undefined;
let lastSessionDisplayName = "";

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

let authRuntime: any;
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

function hostEvent(name: string, data?: unknown) {
  send({ type: "host_event", name, data });
}

function wireSessionEvent(event: any) {
  if (event?.type !== "message_update") return event;
  const assistantMessageEvent = { ...(event.assistantMessageEvent ?? {}) };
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

async function findAvailableModel(runtime: any, providerId: string, modelId: string) {
  const auth = await runtime.checkAuth(providerId);
  if (!auth) throw new Error(`Provider is not configured: ${providerId}`);
  const models = await runtime.getAvailable(providerId);
  const model = models.find((item: any) => item.id === modelId);
  if (!model) throw new Error(`Unknown or unavailable model: ${providerId}/${modelId}`);
  return model;
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block: any) => block?.type === "text")
    .map((block: any) => (typeof block.text === "string" ? block.text : ""))
    .join(" ");
}

function firstUserMessageText(): string {
  if (!sessionManager) return "";
  for (const entry of sessionManager.getEntries()) {
    if (entry?.type !== "message" || entry.message?.role !== "user") continue;
    const text = messageText(entry.message.content).trim();
    if (text) return text;
  }
  return "";
}

function currentSessionDisplayName(fallbackUserMessage = ""): string {
  const explicitName = typeof session?.sessionName === "string" ? session.sessionName.trim() : "";
  if (explicitName) return explicitName;
  return firstUserMessageText() || fallbackUserMessage.trim();
}

function publishSessionDisplayName(fallbackUserMessage = ""): void {
  const name = currentSessionDisplayName(fallbackUserMessage);
  if (name === lastSessionDisplayName) return;
  lastSessionDisplayName = name;
  hostEvent("session_display_name", { name });
}

async function createSession(command: Command) {
  if (session) throw new Error("Session already exists");
  if (!command.cwd) throw new Error("create requires cwd");
  if (!command.agentDir) throw new Error("create requires agentDir");

  const cwdStat = await stat(command.cwd).catch(() => undefined);
  if (!cwdStat?.isDirectory()) throw new Error(`cwd is not a directory: ${command.cwd}`);
  await mkdir(command.agentDir, { recursive: true });

  const faux = fauxProvider({
    tokensPerSecond: command.tokensPerSecond ?? 160,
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

  const finalText = command.scriptedText ?? "Pi Studio SDK 试验完成。";
  faux.setResponses([
    fauxAssistantMessage([
      fauxThinking("我需要先查看项目目录。"),
      fauxToolCall("ls", { path: "." }),
    ]),
    fauxAssistantMessage([fauxText(finalText)]),
  ]);

  const modelRuntime = await ModelRuntime.create({
    authPath: command.authPath ?? join(command.agentDir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);

  let model = faux.getModel();
  const thinkingLevel = normalizeThinkingLevel(command.thinkingLevel);
  if (command.providerId || command.modelId) {
    if (!command.providerId || !command.modelId) {
      throw new Error("create requires providerId and modelId together");
    }
    model = await findAvailableModel(modelRuntime, command.providerId, command.modelId);
  }

  const settingsManager = SettingsManager.inMemory({
    cacheWarming: "off",
    defaultTools: ["ls"],
  });

  const resourceLoader = new DefaultResourceLoader({
    cwd: command.cwd,
    agentDir: command.agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await resourceLoader.reload();

  const sessionDir = join(command.agentDir, "sessions");
  const manager = command.sessionFile
    ? SessionManager.open(command.sessionFile, sessionDir, command.cwd)
    : SessionManager.create(command.cwd, sessionDir);
  const result = await createAgentSession({
    cwd: command.cwd,
    model,
    modelRuntime,
    settingsManager,
    sessionManager: manager,
    resourceLoader,
    tools: ["ls"],
    thinkingLevel,
  });

  session = result.session;
  sessionManager = manager;
  sessionModelRuntime = modelRuntime;
  lastSessionDisplayName = "";
  unsubscribe = session.subscribe((event: any) => {
    send({ type: "event", event: wireSessionEvent(event) });
    if (event?.type === "session_info_changed") {
      publishSessionDisplayName();
    }
    if (event?.type === "message_end" && event.message?.role === "user") {
      publishSessionDisplayName(messageText(event.message.content));
    }
  });
  const requestedName = command.name?.trim();
  if (requestedName) session.setSessionName(requestedName);
  publishSessionDisplayName();

  return {
    cwd: command.cwd,
    agentDir: command.agentDir,
    runtime: runtimeName(),
    runtimeVersion: process.version,
    sessionId: session.sessionId,
    sessionFile: session.sessionFile,
    displayName: currentSessionDisplayName(),
    model: `${model.provider}/${model.id}`,
    providerId: model.provider,
    modelId: model.id,
    thinkingLevel: session.thinkingLevel ?? thinkingLevel,
  };
}

async function startPrompt(command: Command) {
  if (!session) throw new Error("Session does not exist");
  if (activePrompt) throw new Error("A prompt is already active");
  const message = command.message ?? "请完成测试。";

  activePrompt = (async () => {
    try {
      await session.prompt(message);
      hostEvent("prompt_done", { success: true });
    } catch (error) {
      hostEvent("prompt_done", {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      activePrompt = undefined;
    }
  })();

  return { disposition: "started" };
}

async function setSessionModel(command: Command) {
  if (!session) throw new Error("Session does not exist");
  if (!sessionModelRuntime) throw new Error("Session model runtime does not exist");
  if (!command.providerId) throw new Error("set_model requires providerId");
  if (!command.modelId) throw new Error("set_model requires modelId");

  const model = await findAvailableModel(sessionModelRuntime, command.providerId, command.modelId);
  await session.setModel(model);
  session.setThinkingLevel(normalizeThinkingLevel(command.thinkingLevel));

  return {
    model: `${model.provider}/${model.id}`,
    providerId: model.provider,
    modelId: model.id,
    thinkingLevel: session.thinkingLevel ?? normalizeThinkingLevel(command.thinkingLevel),
  };
}

async function disposeSession() {
  abortAuthLogins("Host is shutting down");
  unsubscribe?.();
  unsubscribe = undefined;
  if (session) {
    session.dispose();
    session = undefined;
    sessionManager = undefined;
    sessionModelRuntime = undefined;
    lastSessionDisplayName = "";
  }
  if (authRuntime) {
    await authRuntime.settleCredentialWrites().catch(() => undefined);
  }
  return { disposed: true };
}

async function getAuthRuntime(command: Command) {
  if (authRuntime) return authRuntime;
  if (!command.authPath) throw new Error("auth command requires authPath");
  authRuntime = await ModelRuntime.create({
    authPath: command.authPath,
    modelsPath: null,
    refreshOnCreate: false,
  });
  return authRuntime;
}

async function listAuthProviders(command: Command) {
  const runtime = await getAuthRuntime(command);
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
  const runtime = await getAuthRuntime(command);
  const credentials = await runtime.listCredentials();
  const providers = [];
  const seen = new Set<string>();
  for (const credential of credentials) {
    if (seen.has(credential.providerId)) continue;
    seen.add(credential.providerId);
    const provider = runtime.getProvider(credential.providerId);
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
  const runtime = await getAuthRuntime(command);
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
  const runtime = await getAuthRuntime(command);
  if (!command.providerId) throw new Error("auth_logout requires providerId");
  await runtime.logout(command.providerId);
  return { loggedOut: true };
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
    case "create":
      respond(command.id, true, await createSession(command));
      return;
    case "prompt":
      respond(command.id, true, await startPrompt(command));
      return;
    case "set_model":
      respond(command.id, true, await setSessionModel(command));
      return;
    case "abort":
      if (!session) throw new Error("Session does not exist");
      await session.abort();
      respond(command.id, true, { aborted: true });
      return;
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
    case "dispose":
      respond(command.id, true, await disposeSession());
      return;
    case "shutdown": {
      const data = await disposeSession();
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

const lines = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

let commandChain = Promise.resolve();

lines.on("line", (line) => {
  if (!line.trim()) return;
  commandChain = commandChain.then(() => handleLine(line)).catch((error) => {
    console.error(error);
  });
});

process.on("unhandledRejection", (error) => {
  console.error(error);
});

process.on("uncaughtException", (error) => {
  console.error(error);
  process.exit(1);
});
