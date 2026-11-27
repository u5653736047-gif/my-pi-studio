import { Studio, events, type SessionEvent, type SessionInfo } from "./mygo";

type DisplayKind = "user" | "assistant" | "tool" | "status" | "error";

type DisplayItem = {
  kind: DisplayKind;
  title: string;
  text: string;
  detail?: string;
  time: string;
};

const sessions = new Map<string, SessionInfo>();
const timelines = new Map<string, SessionEvent[]>();
let selectedSessionId: string | null = null;
let createVisible = true;
let renderQueued = false;

const sessionList = element<HTMLDivElement>("session-list");
const sessionTitle = element<HTMLHeadingElement>("session-title");
const sessionSubtitle = element<HTMLParagraphElement>("session-subtitle");
const sessionState = element<HTMLSpanElement>("session-state");
const createPanel = element<HTMLElement>("create-panel");
const projectPathInput = element<HTMLInputElement>("project-path");
const sessionNameInput = element<HTMLInputElement>("session-name");
const createError = element<HTMLParagraphElement>("create-error");
const timeline = element<HTMLElement>("timeline");
const promptInput = element<HTMLTextAreaElement>("prompt-input");
const sendPromptButton = element<HTMLButtonElement>("send-prompt");
const stopSessionButton = element<HTMLButtonElement>("stop-session");
const closeSessionButton = element<HTMLButtonElement>("close-session");

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error(`missing element: ${id}`);
  return value as T;
}

async function main() {
  bindActions();
  events.sessionChanged.on((info) => {
    sessions.set(info.id, info);
    scheduleRender();
  });
  events.sessionEvent.on((event) => {
    addTimelineEvent(event);
  });

  const existingSessions = await Studio.listSessions();
  for (const info of existingSessions) {
    sessions.set(info.id, info);
    const items = await Studio.sessionEvents(info.id);
    for (const item of items) addTimelineEvent(item, false);
  }
  if (existingSessions.length > 0) {
    selectedSessionId = existingSessions[0]?.id ?? null;
    createVisible = false;
  }
  renderAll();
}

function bindActions() {
  element<HTMLButtonElement>("toggle-create").addEventListener("click", () => {
    createVisible = !createVisible;
    renderAll();
  });

  element<HTMLButtonElement>("pick-project").addEventListener("click", async () => {
    try {
      const path = await Studio.pickProject();
      if (path) projectPathInput.value = path;
    } catch (error) {
      createError.textContent = errorText(error);
    }
  });

  element<HTMLButtonElement>("create-session").addEventListener("click", async () => {
    createError.textContent = "";
    const projectPath = projectPathInput.value.trim();
    const name = sessionNameInput.value.trim();
    try {
      const duplicates = projectPath ? await Studio.projectSessions(projectPath) : [];
      let allowDuplicate = false;
      if (duplicates.length > 0) {
        allowDuplicate = window.confirm(`这个项目已经有 ${duplicates.length} 个正在运行的会话。继续创建吗？`);
        if (!allowDuplicate) return;
      }
      const info = await Studio.createSession({ name, projectPath, allowDuplicate });
      sessions.set(info.id, info);
      selectedSessionId = info.id;
      createVisible = false;
      projectPathInput.value = "";
      sessionNameInput.value = "";
      renderAll();
    } catch (error) {
      createError.textContent = errorText(error);
    }
  });

  element<HTMLFormElement>("prompt-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    await sendPrompt();
  });

  promptInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendPrompt();
    }
  });

  stopSessionButton.addEventListener("click", async () => {
    if (!selectedSessionId) return;
    try {
      await Studio.stopSession(selectedSessionId);
    } catch (error) {
      addLocalError(error);
    }
  });

  closeSessionButton.addEventListener("click", async () => {
    if (!selectedSessionId) return;
    if (!window.confirm("关闭这个会话吗？Pi 进程会停止。")) return;
    try {
      await Studio.closeSession(selectedSessionId);
    } catch (error) {
      addLocalError(error);
    }
  });
}

async function sendPrompt() {
  if (!selectedSessionId) return;
  const message = promptInput.value.trim();
  if (!message) return;
  try {
    await Studio.sendPrompt(selectedSessionId, message);
    promptInput.value = "";
  } catch (error) {
    addLocalError(error);
  }
}

function addLocalError(error: unknown) {
  if (!selectedSessionId) {
    createError.textContent = errorText(error);
    return;
  }
  addTimelineEvent({
    sequence: Date.now(),
    sessionId: selectedSessionId,
    kind: "error",
    name: "local_error",
    data: { message: errorText(error) },
    time: new Date().toISOString(),
  });
}

function addTimelineEvent(event: SessionEvent, schedule = true) {
  const items = timelines.get(event.sessionId) ?? [];
  if (!items.some((item) => item.sequence === event.sequence)) {
    items.push(event);
    items.sort((a, b) => a.sequence - b.sequence);
    while (items.length > 500) items.shift();
    timelines.set(event.sessionId, items);
  }
  if (schedule) scheduleRender();
}

function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderAll();
  });
}

function renderAll() {
  renderSessions();
  renderWorkspace();
}

function renderSessions() {
  sessionList.replaceChildren();
  if (sessions.size === 0) {
    const empty = document.createElement("div");
    empty.className = "session-empty";
    empty.textContent = "还没有会话。";
    sessionList.append(empty);
    return;
  }

  for (const info of sessions.values()) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `session-item${info.id === selectedSessionId ? " selected" : ""}`;
    button.addEventListener("click", () => {
      selectedSessionId = info.id;
      renderAll();
    });

    const title = document.createElement("div");
    title.className = "session-item-title";
    const name = document.createElement("span");
    name.textContent = info.name;
    const state = document.createElement("span");
    state.className = "state-badge";
    state.textContent = stateLabel(info.state);
    title.append(name, state);

    const path = document.createElement("div");
    path.className = "session-item-path";
    path.textContent = info.projectPath;
    button.append(title, path);
    sessionList.append(button);
  }
}

function renderWorkspace() {
  const info = selectedSessionId ? sessions.get(selectedSessionId) : undefined;
  createPanel.classList.toggle("hidden", !createVisible);

  if (!info) {
    sessionTitle.textContent = "创建会话";
    sessionSubtitle.textContent = "选择一个项目目录开始使用。";
    sessionState.textContent = "未启动";
    sessionState.className = "state-badge";
  } else {
    sessionTitle.textContent = info.name;
    sessionSubtitle.textContent = `${info.projectPath}${info.model ? ` · ${info.model}` : ""}`;
    sessionState.textContent = stateLabel(info.state);
    sessionState.className = `state-badge ${info.state}`;
  }

  const canSend = info?.state === "running";
  promptInput.disabled = !canSend;
  sendPromptButton.disabled = !canSend;
  stopSessionButton.disabled = info?.state !== "busy";
  closeSessionButton.disabled = !info || !isActive(info.state);
  renderTimeline();
}

function renderTimeline() {
  timeline.replaceChildren();
  if (!selectedSessionId) {
    const empty = document.createElement("div");
    empty.className = "timeline-empty";
    empty.textContent = "创建会话后，这里会显示 Pi 的运行过程。";
    timeline.append(empty);
    return;
  }

  const items = displayItems(timelines.get(selectedSessionId) ?? []);
  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "timeline-empty";
    empty.textContent = "发送一条消息开始运行。";
    timeline.append(empty);
    return;
  }
  for (const item of items) timeline.append(renderItem(item));
  timeline.scrollTop = timeline.scrollHeight;
}

function renderItem(item: DisplayItem): HTMLElement {
  const box = document.createElement("article");
  box.className = `event-item ${item.kind}`;
  if (item.kind === "status") {
    box.textContent = item.text;
    return box;
  }

  const head = document.createElement("div");
  head.className = "event-head";
  const title = document.createElement("span");
  title.className = "event-title";
  title.textContent = item.title;
  const time = document.createElement("span");
  time.className = "event-time";
  time.textContent = formatTime(item.time);
  head.append(title, time);

  const body = document.createElement("p");
  body.className = "event-body";
  body.textContent = item.text;
  box.append(head, body);

  if (item.detail) {
    const detail = document.createElement("details");
    detail.className = "event-detail";
    const summary = document.createElement("summary");
    summary.textContent = "详细信息";
    const pre = document.createElement("pre");
    pre.textContent = item.detail;
    detail.append(summary, pre);
    box.append(detail);
  }
  return box;
}

function displayItems(events: SessionEvent[]): DisplayItem[] {
  const items: DisplayItem[] = [];
  let assistant: DisplayItem | undefined;

  const ensureAssistant = (time: string) => {
    if (!assistant) {
      assistant = { kind: "assistant", title: "Pi", text: "", time };
      items.push(assistant);
    }
    return assistant;
  };

  for (const event of events) {
    const data = asObject(event.data);
    if (event.kind === "user") {
      items.push({
        kind: "user",
        title: "你",
        text: stringValue(data?.text),
        time: event.time,
      });
      continue;
    }
    if (event.kind === "error") {
      items.push({
        kind: "error",
        title: "错误",
        text: stringValue(data?.message) || event.name,
        detail: stringValue(data?.raw),
        time: event.time,
      });
      continue;
    }
    if (event.kind === "system") {
      if (event.name === "create_start") items.push(statusItem("正在创建会话。", event.time));
      if (event.name === "created") items.push(statusItem("会话创建完成。", event.time));
      if (event.name === "closed") items.push(statusItem("会话已关闭。", event.time));
      continue;
    }
    if (event.kind === "host") {
      if (event.name === "prompt_done" && data?.success === false) {
        items.push({
          kind: "error",
          title: "运行失败",
          text: stringValue(data.error) || "Pi 运行失败。",
          time: event.time,
        });
      }
      continue;
    }
    if (event.kind !== "pi" || !data) continue;

    switch (event.name) {
      case "agent_start":
        items.push(statusItem("Pi 开始运行。", event.time));
        assistant = undefined;
        break;
      case "agent_settled":
        items.push(statusItem(data.aborted === true ? "Pi 已停止。" : "Pi 运行完成。", event.time));
        break;
      case "message_update":
        applyMessageUpdate(ensureAssistant, data, event.time);
        break;
      case "message_end":
        if (messageRole(data.message) === "assistant") {
          const text = messageText(data.message);
          if (assistant) {
            if (text) assistant.text = text;
            assistant = undefined;
          } else if (text) {
            items.push({ kind: "assistant", title: "Pi", text, time: event.time });
          }
        }
        break;
      case "tool_execution_start":
        items.push({
          kind: "tool",
          title: `工具：${stringValue(data.toolName) || "未知"}`,
          text: "开始执行",
          detail: truncate(compactJSON(data.args)),
          time: event.time,
        });
        break;
      case "tool_execution_end":
        items.push({
          kind: "tool",
          title: `工具：${stringValue(data.toolName) || "未知"}`,
          text: data.isError === true ? "执行失败" : "执行完成",
          detail: truncate(toolResultText(data.result) || compactJSON(data.result)),
          time: event.time,
        });
        break;
    }
  }
  return items;
}

function applyMessageUpdate(
  ensureAssistant: (time: string) => DisplayItem,
  data: Record<string, unknown>,
  time: string,
) {
  const update = asObject(data.assistantMessageEvent);
  if (!update) return;
  const type = stringValue(update.type);
  if (type === "text_delta") {
    ensureAssistant(time).text += stringValue(update.delta);
  }
  if (type === "text_end") {
    const content = stringValue(update.content);
    if (content) ensureAssistant(time).text = content;
  }
  if (type === "thinking_delta") {
    const item = ensureAssistant(time);
    item.detail = `${item.detail ?? ""}${stringValue(update.delta)}`;
  }
  if (type === "thinking_end") {
    const content = stringValue(update.content);
    if (content) ensureAssistant(time).detail = content;
  }
}

function messageRole(message: unknown): string {
  return stringValue(asObject(message)?.role);
}

function messageText(message: unknown): string {
  const content = asObject(message)?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    const item = asObject(block);
    if (item?.type === "text") parts.push(stringValue(item.text));
  }
  return parts.join("");
}

function toolResultText(result: unknown): string {
  const content = asObject(result)?.content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    const item = asObject(block);
    if (item?.type === "text") parts.push(stringValue(item.text));
  }
  return parts.join("\n");
}

function statusItem(text: string, time: string): DisplayItem {
  return { kind: "status", title: "", text, time };
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function compactJSON(value: unknown): string {
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return String(value);
  }
}

function truncate(text: string, max = 2400): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n...`;
}

function stateLabel(state: string): string {
  switch (state) {
    case "starting":
      return "启动中";
    case "running":
      return "空闲";
    case "busy":
      return "运行中";
    case "stopping":
      return "停止中";
    case "stopped":
      return "已停止";
    case "error":
      return "错误";
    default:
      return state;
  }
}

function isActive(state: string): boolean {
  return state === "starting" || state === "running" || state === "busy" || state === "stopping";
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString();
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

void main().catch((error) => {
  createError.textContent = errorText(error);
});
