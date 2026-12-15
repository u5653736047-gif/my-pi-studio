import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/noto-sans-sc";
import "../src/styles/index.css";
import { startApp } from "../src/app";

const hour = 60 * 60 * 1000;
const now = Date.now();

function makeSession(id: string, name: string, hoursAgo: number) {
  const time = new Date(now - hoursAgo * hour).toISOString();
  return {
    id,
    name,
    projectPath: "D:/demo",
    state: "running",
    hasUserMessages: true,
    model: "",
    runtime: "",
    createdAt: time,
    updatedAt: time,
  };
}

const mode = new URLSearchParams(location.search).get("mode");
const sessions = mode === "old"
  ? [makeSession("s-old30", "old 30h", 30), makeSession("s-old40", "old 40h", 40)]
  : [
      makeSession("s-recent1", "recent 1h", 1),
      makeSession("s-recent2", "recent 2h", 2),
      makeSession("s-recent3", "recent 3h", 3),
      makeSession("s-recent4", "recent 4h", 4),
      makeSession("s-recent5", "recent 5h", 5),
      makeSession("s-recent6", "recent 6h", 6),
      makeSession("s-old30", "old 30h", 30),
    ];

const eventCalls: string[] = [];
const testState = { eventCalls, sessions, ready: false };
(globalThis as unknown as { startupTest: typeof testState }).startupTest = testState;

function eventsFor(sessionId: string) {
  const time = new Date(now).toISOString();
  return [
    { sequence: 1, sessionId, kind: "user", name: "prompt", data: { text: `prompt-${sessionId}` }, time },
    { sequence: 2, sessionId, kind: "pi", name: "message_start", data: { message: { role: "assistant" } }, time },
    {
      sequence: 3,
      sessionId,
      kind: "pi",
      name: "message_end",
      data: {
        message: {
          role: "assistant",
          content: [{ type: "text", text: `answer-${sessionId}` }],
          stopReason: "stop",
        },
      },
      time,
    },
    { sequence: 4, sessionId, kind: "host", name: "prompt_done", data: { success: true }, time },
  ];
}

const resourceSettings = {
  version: 1,
  skillsEnabled: true,
  agentsFilesEnabled: true,
  disabledSkills: [],
  skillPaths: [],
};
const resourceSnapshot = {
  projectTrusted: true,
  skillsEnabled: true,
  agentsFilesEnabled: true,
  skills: [],
  contextFiles: [],
  diagnostics: [],
  tools: [],
  skillPaths: [],
  disabledSkills: [],
};

function handle(method: string, args: unknown[]): Promise<unknown> {
  switch (method) {
    case "Studio.HasStudioSettings":
      return Promise.resolve(true);
    case "Studio.GetStudioSettings":
      return Promise.resolve({
        version: 1,
        theme: "dark",
        defaultModel: { providerId: "", modelId: "", thinkingLevel: "" },
        selectedAgentPresetId: "",
        testModelAccepted: false,
        toolDisplay: { successExpansion: "", failureExpansion: "" },
        terminal: { defaultTool: "none", bashPath: "", powerShellPath: "" },
        updates: { prereleases: false },
      });
    case "Studio.GetUpdateStatus":
      return Promise.resolve({
        enabled: false,
        currentVersion: "test",
        availableVersion: null,
        automaticChecks: true,
        automaticDownloads: false,
        prereleases: false,
        lastCheck: null,
      });
    case "Studio.ListSessions":
      return Promise.resolve(sessions);
    case "Studio.SessionEvents":
      eventCalls.push(String(args[0]));
      return Promise.resolve(eventsFor(String(args[0])));
    case "Studio.GetResourceSettings":
      return Promise.resolve(resourceSettings);
    case "Studio.ListResources":
      return Promise.resolve(resourceSnapshot);
    case "Studio.GetProjectTrust":
      return Promise.resolve({ projectPath: String(args[0] ?? ""), required: false, decision: "trusted", matchedPath: "" });
    case "Studio.GitStatus":
      return Promise.resolve({ repository: false, ahead: 0, behind: 0, added: 0, removed: 0, changes: [] });
    case "Studio.ListWorkspaceFiles":
      return Promise.resolve({ root: String(args[0] ?? ""), git: false, paths: [], truncated: false });
    case "Studio.ListAgentPresets":
    case "Studio.ListAuthProviders":
    case "Studio.ListConfiguredModelProviders":
      return Promise.resolve([]);
    default:
      return Promise.resolve(undefined);
  }
}

(globalThis as unknown as { mygo: unknown }).mygo = {
  platform: "windows",
  windowId: 1,
  version: "test",
  locale: "zh-CN",
  dir: "ltr",
  preferences: {},
  windowActive: true,
  callWith: (method: string, args: unknown[]) => handle(method, args),
  call: (method: string, ...args: unknown[]) => handle(method, args),
  on: () => () => {},
  once: () => () => {},
  channel: () => ({ onmessage: null, close: () => {} }),
  window: {
    minimize: async () => {},
    maximize: async () => {},
    unmaximize: async () => {},
    toggleMaximize: async () => {},
    isMaximized: async () => false,
    toggleFullScreen: async () => {},
    close: async () => {},
    setTitle: async () => {},
  },
};

const root = document.getElementById("app");
if (!root) throw new Error("missing element: app");
await startApp(root);
testState.ready = true;
