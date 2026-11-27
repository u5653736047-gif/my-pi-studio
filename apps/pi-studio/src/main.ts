import { Studio, events, type SessionEvent, type SessionInfo } from "./mygo";

type DisplayKind = "user" | "assistant" | "tool" | "status" | "error";

type DisplayItem = {
  kind: DisplayKind;
  title: string;
  text: string;
  detail?: string;
  time: string;
  toolName?: string;
  toolState?: "running" | "done" | "error";
};

const sessions = new Map<string, SessionInfo>();
const timelines = new Map<string, SessionEvent[]>();
let selectedSessionId: string | null = null;
let createVisible = false;
let renderQueued = false;

const sessionList = element<HTMLDivElement>("session-list");
const sessionCount = element<HTMLSpanElement>("session-count");
const sessionSearch = element<HTMLInputElement>("session-search");
const workspaceName = element<HTMLHeadingElement>("workspace-name");
const workspacePath = element<HTMLParagraphElement>("workspace-path");
const sessionState = element<HTMLSpanElement>("session-state");
const inspectorContent = element<HTMLDivElement>("inspector-content");
const createModal = element<HTMLDivElement>("create-modal");
const projectPathInput = element<HTMLInputElement>("project-path");
const sessionNameInput = element<HTMLInputElement>("session-name");
const createError = element<HTMLDivElement>("create-error");
const timeline = element<HTMLElement>("timeline");
const promptInput = element<HTMLTextAreaElement>("prompt-input");
const promptForm = element<HTMLFormElement>("prompt-form");
const composerHint = element<HTMLSpanElement>("composer-hint");
const sendButton = element<HTMLButtonElement>("send-button");
const stopButton = element<HTMLButtonElement>("stop-button");
const closeSessionButton = element<HTMLButtonElement>("close-session-button");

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
    selectedSessionId = sortedSessions()[0]?.id ?? null;
  }
  renderAll();
}

function bindActions() {
  element<HTMLButtonElement>("toggle-create").addEventListener("click", openCreateModal);
  element<HTMLButtonElement>("close-create").addEventListener("click", closeCreateModal);
  element<HTMLButtonElement>("cancel-create").addEventListener("click", closeCreateModal);
  element<HTMLDivElement>("create-backdrop").addEventListener("click", closeCreateModal);

  element<HTMLButtonElement>("browse-directory").addEventListener("click", async () => {
    try {
      const path = await Studio.pickProject();
      if (path) projectPathInput.value = path;
      showCreateError("");
    } catch (error) {
      showCreateError(errorText(error));
    }
  });

  element<HTMLButtonElement>("create-session").addEventListener("click", createSession);

  sessionSearch.addEventListener("input", renderSessions);

  promptForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    await sendPrompt();
  });

  promptInput.addEventListener("input", resizePromptInput);
  promptInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendPrompt();
    }
  });

  stopButton.addEventListener("click", async () => {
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

  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
      event.preventDefault();
      openCreateModal();
    }
    if (event.key === "Escape" && createVisible) closeCreateModal();
  });
}

function openCreateModal() {
  createVisible = true;
  renderCreateModal();
  requestAnimationFrame(() => projectPathInput.focus());
}

function closeCreateModal() {
  createVisible = false;
  showCreateError("");
  renderCreateModal();
}

async function createSession() {
  showCreateError("");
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
    promptInput.value = "";
    resizePromptInput();
    renderAll();
    promptInput.focus();
  } catch (error) {
    showCreateError(errorText(error));
  }
}

async function sendPrompt() {
  if (!selectedSessionId) return;
  const message = promptInput.value.trim();
  if (!message) return;
  try {
    await Studio.sendPrompt(selectedSessionId, message);
    promptInput.value = "";
    resizePromptInput();
  } catch (error) {
    addLocalError(error);
  }
}

function addLocalError(error: unknown) {
  if (!selectedSessionId) {
    showCreateError(errorText(error));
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
  renderCreateModal();
}

function renderCreateModal() {
  createModal.classList.toggle("hidden", !createVisible);
  createModal.setAttribute("aria-hidden", createVisible ? "false" : "true");
}

function renderSessions() {
  sessionList.replaceChildren();
  const allSessions = sortedSessions();
  const query = sessionSearch.value.trim().toLowerCase();
  const visibleSessions = query
    ? allSessions.filter((info) => sessionMatches(info, query))
    : allSessions;

  sessionCount.textContent = String(allSessions.length);
  if (visibleSessions.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-sessions";
    empty.textContent = allSessions.length === 0 ? "还没有会话。创建一个会话开始工作。" : "没有匹配的会话。";
    sessionList.append(empty);
    return;
  }

  for (const info of visibleSessions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `session-item${info.id === selectedSessionId ? " active" : ""}`;
    button.addEventListener("click", () => {
      selectedSessionId = info.id;
      renderAll();
    });

    const status = document.createElement("span");
    status.className = `session-status ${info.state}`;

    const main = document.createElement("div");
    main.className = "session-main";

    const titleRow = document.createElement("div");
    titleRow.className = "session-title-row";
    const title = document.createElement("span");
    title.className = "session-title";
    title.textContent = info.name || "未命名会话";
    const state = document.createElement("span");
    state.className = "session-state-label";
    state.textContent = stateLabel(info.state);
    titleRow.append(title, state);

    const path = document.createElement("div");
    path.className = "session-project";
    path.textContent = compactPath(info.projectPath);
    main.append(titleRow, path);
    button.append(status, main);
    sessionList.append(button);
  }
}

function renderWorkspace() {
  const info = selectedSessionId ? sessions.get(selectedSessionId) : undefined;

  if (!info) {
    workspaceName.textContent = "未选择会话";
    workspacePath.textContent = "创建或选择一个会话开始工作";
    sessionState.textContent = "空闲";
    sessionState.removeAttribute("data-state");
  } else {
    workspaceName.textContent = info.name || "未命名会话";
    workspacePath.textContent = info.projectPath;
    sessionState.textContent = stateLabel(info.state);
    sessionState.setAttribute("data-state", info.state);
  }

  const canSend = info?.state === "running";
  promptInput.disabled = !canSend;
  sendButton.disabled = !canSend;
  stopButton.disabled = info?.state !== "busy";
  closeSessionButton.disabled = !info || !isActive(info.state);

  if (!info) composerHint.textContent = "选择一个会话后输入。按 Ctrl+N 新建会话。";
  else if (info.state === "busy") composerHint.textContent = "Pi 正在运行。你可以停止当前任务。";
  else if (info.state === "running") composerHint.textContent = "Enter 发送。Shift+Enter 换行。";
  else composerHint.textContent = "当前会话不能输入。";

  renderTimeline();
  renderInspector(info);
}

function renderTimeline() {
  const shouldStick = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 120;
  timeline.replaceChildren();

  if (!selectedSessionId) {
    timeline.append(emptyWorkspace());
    return;
  }

  const items = displayItems(timelines.get(selectedSessionId) ?? []);
  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const mark = document.createElement("div");
    mark.className = "empty-mark";
    mark.textContent = "π";
    const title = document.createElement("h2");
    title.textContent = "给 Pi 一个任务";
    const text = document.createElement("p");
    text.textContent = "描述你要修改的功能、要修复的问题或要检查的代码。Pi 会在这里展示每一步操作。";
    empty.append(mark, title, text);
    timeline.append(empty);
    return;
  }

  for (const item of items) timeline.append(renderItem(item));
  if (shouldStick) timeline.scrollTop = timeline.scrollHeight;
}

function emptyWorkspace(): HTMLElement {
  const empty = document.createElement("div");
  empty.className = "empty-state";

  const mark = document.createElement("div");
  mark.className = "empty-mark";
  mark.textContent = "π";

  const title = document.createElement("h2");
  title.textContent = sessions.size === 0 ? "今天想完成什么？" : "选择一个会话";

  const text = document.createElement("p");
  text.textContent = sessions.size === 0
    ? "Pi Studio 可以管理多个 Pi 编程会话。每个会话独立运行，并展示完整的执行过程。"
    : "从左侧选择一个会话，或创建一个新的会话。";

  empty.append(mark, title, text);

  if (sessions.size === 0) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button primary";
    button.textContent = "新建会话";
    button.addEventListener("click", openCreateModal);
    empty.append(button);

    const hints = document.createElement("div");
    hints.className = "empty-hints";
    for (const item of ["检查项目结构", "修复一个错误", "实现一个功能"]) {
      const hint = document.createElement("div");
      hint.className = "empty-hint";
      hint.textContent = item;
      hints.append(hint);
    }
    empty.append(hints);
  }
  return empty;
}

function renderItem(item: DisplayItem): HTMLElement {
  if (item.kind === "user") return renderUserItem(item);
  if (item.kind === "tool") return renderToolItem(item);
  if (item.kind === "status") return renderStatusItem(item);
  if (item.kind === "error") return renderErrorItem(item);
  return renderAssistantItem(item);
}

function renderUserItem(item: DisplayItem): HTMLElement {
  const box = document.createElement("article");
  box.className = "event-item event-user";
  const body = document.createElement("div");
  body.className = "event-body";
  body.textContent = item.text;
  box.append(body);
  return box;
}

function renderAssistantItem(item: DisplayItem): HTMLElement {
  const box = document.createElement("article");
  box.className = "event-item event-assistant";
  box.append(renderEventHeader("π", item.title, item.time));

  const body = document.createElement("div");
  body.className = "event-body";
  body.textContent = item.text;
  box.append(body);

  if (item.detail) {
    const detail = document.createElement("details");
    detail.className = "thinking-details";
    const summary = document.createElement("summary");
    summary.textContent = "思考过程";
    const pre = document.createElement("pre");
    pre.textContent = item.detail;
    detail.append(summary, pre);
    box.append(detail);
  }
  return box;
}

function renderToolItem(item: DisplayItem): HTMLElement {
  const box = document.createElement("article");
  box.className = `event-item event-tool ${item.toolState ?? "done"}`;

  const summary = document.createElement("div");
  summary.className = "tool-summary";

  const dot = document.createElement("span");
  dot.className = "tool-status-dot";

  const name = document.createElement("span");
  name.className = "tool-name";
  name.textContent = item.toolName || "tool";

  const label = document.createElement("span");
  label.className = "tool-label";
  label.textContent = item.text;

  const state = document.createElement("span");
  state.className = "tool-state-label";
  state.textContent = toolStateLabel(item.toolState);

  summary.append(dot, name, label, state);
  box.append(summary);

  if (item.detail) {
    const detail = document.createElement("details");
    detail.className = "tool-output";
    const summaryElement = document.createElement("summary");
    summaryElement.textContent = "查看输入和输出";
    const pre = document.createElement("pre");
    pre.className = "tool-detail";
    pre.textContent = item.detail;
    detail.append(summaryElement, pre);
    box.append(detail);
  }
  return box;
}

function renderStatusItem(item: DisplayItem): HTMLElement {
  const box = document.createElement("div");
  box.className = "event-item event-status";
  box.textContent = item.text;
  return box;
}

function renderErrorItem(item: DisplayItem): HTMLElement {
  const box = document.createElement("article");
  box.className = "event-item event-error";
  box.textContent = item.text;
  if (item.detail) {
    const pre = document.createElement("pre");
    pre.className = "event-detail";
    pre.textContent = item.detail;
    box.append(pre);
  }
  return box;
}

function renderEventHeader(avatar: string, title: string, time: string): HTMLElement {
  const head = document.createElement("div");
  head.className = "event-header";
  const avatarElement = document.createElement("span");
  avatarElement.className = "event-avatar";
  avatarElement.textContent = avatar;
  const titleElement = document.createElement("span");
  titleElement.className = "event-title";
  titleElement.textContent = title;
  const timeElement = document.createElement("span");
  timeElement.className = "event-meta";
  timeElement.textContent = formatTime(time);
  head.append(avatarElement, titleElement, timeElement);
  return head;
}

function renderInspector(info: SessionInfo | undefined) {
  inspectorContent.replaceChildren();
  if (!info) {
    const empty = document.createElement("div");
    empty.className = "inspector-empty";
    empty.textContent = "选择会话后，这里会显示项目、模型和运行信息。";
    inspectorContent.append(empty);
    return;
  }

  const details = inspectorGroup("基本信息");
  details.append(
    inspectorRow("状态", stateLabel(info.state)),
    inspectorRow("模型", info.model || "未设置"),
    inspectorRow("运行方式", info.runtime || "未设置"),
    inspectorRow("项目", compactPath(info.projectPath), true),
    inspectorRow("创建时间", formatDateTime(info.createdAt)),
  );

  const rawEvents = timelines.get(info.id) ?? [];
  const stats = inspectorGroup("运行统计");
  stats.append(
    inspectorRow("事件", String(rawEvents.length)),
    inspectorRow("用户消息", String(rawEvents.filter((item) => item.kind === "user").length)),
    inspectorRow("工具调用", String(rawEvents.filter((item) => item.name === "tool_execution_start").length)),
    inspectorRow("错误", String(rawEvents.filter((item) => item.kind === "error").length)),
  );

  inspectorContent.append(details, stats);
}

function inspectorGroup(title: string): HTMLElement {
  const group = document.createElement("section");
  group.className = "inspector-group";
  const heading = document.createElement("div");
  heading.className = "inspector-group-title";
  heading.textContent = title;
  group.append(heading);
  return group;
}

function inspectorRow(label: string, value: string, mono = false): HTMLElement {
  const row = document.createElement("div");
  row.className = "inspector-row";
  const labelElement = document.createElement("span");
  labelElement.className = "inspector-label";
  labelElement.textContent = label;
  const valueElement = document.createElement("span");
  valueElement.className = `inspector-value${mono ? " mono" : ""}`;
  valueElement.textContent = value;
  row.append(labelElement, valueElement);
  return row;
}

function displayItems(events: SessionEvent[]): DisplayItem[] {
  const items: DisplayItem[] = [];
  const toolItems = new Map<string, DisplayItem>();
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
      if (event.name === "create_start") items.push(statusItem("正在创建会话", event.time));
      if (event.name === "created") items.push(statusItem("会话已就绪", event.time));
      if (event.name === "closed") items.push(statusItem("会话已关闭", event.time));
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
        items.push(statusItem("Pi 开始运行", event.time));
        assistant = undefined;
        break;
      case "agent_settled":
        items.push(statusItem(data.aborted === true ? "Pi 已停止" : "Pi 运行完成", event.time));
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
      case "tool_execution_start": {
        const key = toolKey(data, event.sequence);
        const toolName = stringValue(data.toolName) || "未知工具";
        const item: DisplayItem = {
          kind: "tool",
          title: "工具",
          toolName,
          toolState: "running",
          text: toolTarget(data.args) || "正在执行",
          detail: truncate(compactJSON(data.args)),
          time: event.time,
        };
        toolItems.set(key, item);
        items.push(item);
        break;
      }
      case "tool_execution_end": {
        const key = toolKey(data, event.sequence);
        const existing = toolItems.get(key);
        const result = toolResultText(data.result) || compactJSON(data.result);
        if (existing) {
          existing.toolState = data.isError === true ? "error" : "done";
          existing.detail = truncate(joinNonEmpty(existing.detail, result));
          existing.time = event.time;
        } else {
          items.push({
            kind: "tool",
            title: "工具",
            toolName: stringValue(data.toolName) || "未知工具",
            toolState: data.isError === true ? "error" : "done",
            text: "执行完成",
            detail: truncate(result),
            time: event.time,
          });
        }
        break;
      }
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

function toolKey(data: Record<string, unknown>, sequence: number): string {
  return (
    stringValue(data.toolCallId) ||
    stringValue(data.toolCallID) ||
    stringValue(data.id) ||
    `sequence-${sequence}`
  );
}

function toolTarget(args: unknown): string {
  const value = asObject(args);
  if (!value) return "";
  const candidate =
    stringValue(value.path) ||
    stringValue(value.file_path) ||
    stringValue(value.filePath) ||
    stringValue(value.command) ||
    stringValue(value.cmd) ||
    stringValue(value.url) ||
    stringValue(value.pattern);
  return singleLine(candidate, 120);
}

function toolStateLabel(state: DisplayItem["toolState"]): string {
  if (state === "running") return "运行中";
  if (state === "error") return "失败";
  return "完成";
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

function sessionMatches(info: SessionInfo, query: string): boolean {
  return [info.name, info.projectPath, info.model, stateLabel(info.state)]
    .filter(Boolean)
    .some((value) => value.toLowerCase().includes(query));
}

function sortedSessions(): SessionInfo[] {
  return [...sessions.values()].sort((a, b) => {
    const aTime = Date.parse(a.updatedAt || a.createdAt || "");
    const bTime = Date.parse(b.updatedAt || b.createdAt || "");
    return bTime - aTime;
  });
}

function compactPath(path: string): string {
  if (path.length <= 44) return path;
  return `...${path.slice(-41)}`;
}

function singleLine(text: string, max: number): string {
  const value = text.replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

function joinNonEmpty(...parts: Array<string | undefined>): string {
  return parts.filter((part): part is string => Boolean(part)).join("\n\n");
}

function resizePromptInput() {
  promptInput.style.height = "0px";
  promptInput.style.height = `${Math.min(promptInput.scrollHeight, 180)}px`;
}

function showCreateError(text: string) {
  createError.textContent = text;
  createError.classList.toggle("hidden", text.length === 0);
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
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "未知";
  return date.toLocaleString([], { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

void main().catch((error) => {
  console.error(error);
  renderAll();
  showCreateError(errorText(error));
});
