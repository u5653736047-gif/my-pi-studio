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
  toolInput?: string;
  toolOutput?: string;
  duration?: string;
};

const sessions = new Map<string, SessionInfo>();
const timelines = new Map<string, SessionEvent[]>();
let selectedSessionId: string | null = null;
let createVisible = false;
let renderQueued = false;
let pendingPrompt = "";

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
const createButton = element<HTMLButtonElement>("create-session");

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
  updateCreateButtonState();
  element<HTMLButtonElement>("toggle-create").addEventListener("click", openCreateModal);
  element<HTMLButtonElement>("close-create").addEventListener("click", closeCreateModal);
  element<HTMLButtonElement>("cancel-create").addEventListener("click", closeCreateModal);
  element<HTMLDivElement>("create-backdrop").addEventListener("click", closeCreateModal);

  element<HTMLButtonElement>("browse-directory").addEventListener("click", async () => {
    try {
      const path = await Studio.pickProject();
      if (path) projectPathInput.value = path;
      showCreateError("");
      updateCreateButtonState();
    } catch (error) {
      showCreateError(errorText(error));
    }
  });

  createButton.addEventListener("click", createSession);
  projectPathInput.addEventListener("input", updateCreateButtonState);
  sessionNameInput.addEventListener("input", updateCreateButtonState);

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
    if (!(event.ctrlKey || event.metaKey)) {
      if (event.key === "Escape" && createVisible) closeCreateModal();
      return;
    }
    const key = event.key.toLowerCase();
    if (key === "n") {
      event.preventDefault();
      openCreateModal();
    }
    if (key === "k") {
      event.preventDefault();
      sessionSearch.focus();
      sessionSearch.select();
    }
    if (key === "l" && !promptInput.disabled) {
      event.preventDefault();
      promptInput.focus();
    }
  });
}

function openCreateModal() {
  createVisible = true;
  updateCreateButtonState();
  renderCreateModal();
  requestAnimationFrame(() => projectPathInput.focus());
}

function closeCreateModal() {
  createVisible = false;
  pendingPrompt = "";
  showCreateError("");
  renderCreateModal();
}

async function createSession() {
  showCreateError("");
  const projectPath = projectPathInput.value.trim();
  const name = sessionNameInput.value.trim();
  if (!projectPath) {
    showCreateError("请选择或输入项目目录。");
    updateCreateButtonState();
    return;
  }
  try {
    const duplicates = await Studio.projectSessions(projectPath);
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
    promptInput.value = pendingPrompt;
    pendingPrompt = "";
    updateCreateButtonState();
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
    path.title = info.projectPath;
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
    workspacePath.removeAttribute("title");
    sessionState.textContent = "就绪";
    sessionState.removeAttribute("data-state");
  } else {
    workspaceName.textContent = info.name || "未命名会话";
    workspacePath.textContent = info.projectPath;
    workspacePath.title = info.projectPath;
    sessionState.textContent = stateLabel(info.state);
    sessionState.setAttribute("data-state", info.state);
  }

  const canSend = info?.state === "running";
  const canStop = info?.state === "busy";
  const canClose = Boolean(info && isActive(info.state));
  promptInput.disabled = !canSend;
  sendButton.disabled = !canSend;
  stopButton.disabled = !canStop;
  stopButton.hidden = !canStop;
  closeSessionButton.disabled = !canClose;
  closeSessionButton.hidden = !canClose;

  if (!info) composerHint.textContent = "Ctrl+N 新建会话。Ctrl+K 搜索会话。";
  else if (info.state === "busy") composerHint.textContent = "Pi 正在运行。你可以从右上角停止当前任务。";
  else if (info.state === "running") composerHint.textContent = "Enter 发送。Shift+Enter 换行。Ctrl+L 回到输入框。";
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
    empty.append(mark, title, text, promptSuggestions());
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
    hints.className = "prompt-suggestions";
    const suggestions: Array<[string, string]> = [
      ["检查项目结构", "查看这个项目的结构，并说明主要入口。"],
      ["修复一个错误", "检查这个项目中最值得修复的问题，并给出原因。"],
      ["实现一个功能", "选择一个安全的小改进，完成修改并运行验证。"],
    ];
    for (const [label, prompt] of suggestions) {
      const hint = document.createElement("button");
      hint.type = "button";
      hint.className = "prompt-suggestion";
      const title = document.createElement("strong");
      title.textContent = label;
      const text = document.createElement("span");
      text.textContent = prompt;
      hint.append(title, text);
      hint.addEventListener("click", () => {
        pendingPrompt = prompt;
        openCreateModal();
      });
      hints.append(hint);
    }
    empty.append(hints);
  }
  return empty;
}

function promptSuggestions(): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "prompt-suggestions";
  const suggestions: Array<[string, string]> = [
    ["了解项目", "查看这个项目的结构，并说明主要入口。"],
    ["检查问题", "检查这个项目中最值得修复的问题，并给出原因。"],
    ["小步修改", "选择一个安全的小改进，完成修改并运行验证。"],
  ];
  for (const [label, prompt] of suggestions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "prompt-suggestion";
    const title = document.createElement("strong");
    title.textContent = label;
    const text = document.createElement("span");
    text.textContent = prompt;
    button.append(title, text);
    button.addEventListener("click", () => {
      promptInput.value = prompt;
      resizePromptInput();
      promptInput.focus();
    });
    wrap.append(button);
  }
  return wrap;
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
  body.className = "event-body markdown-body";
  renderMarkdown(body, item.text);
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
  state.textContent = `${toolStateLabel(item.toolState)}${item.duration ? ` · ${item.duration}` : ""}`;

  summary.append(dot, name, label, state);
  box.append(summary);

  if (item.toolInput || item.toolOutput) {
    const detail = document.createElement("details");
    detail.className = "tool-output";
    const summaryElement = document.createElement("summary");
    summaryElement.textContent = "查看输入和输出";
    detail.append(summaryElement);
    if (item.toolInput) detail.append(toolDetailSection("输入", item.toolInput));
    if (item.toolOutput) detail.append(toolDetailSection("输出", item.toolOutput));
    box.append(detail);
  }
  return box;
}

function toolDetailSection(title: string, text: string): HTMLElement {
  const section = document.createElement("section");
  section.className = "tool-detail-section";
  const heading = document.createElement("div");
  heading.className = "tool-detail-title";
  heading.textContent = title;
  const pre = document.createElement("pre");
  pre.className = "tool-detail";
  pre.textContent = text;
  section.append(heading, pre);
  return section;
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

function renderMarkdown(container: HTMLElement, text: string) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (!trimmed) {
      index += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[index] ?? "");
        index += 1;
      }
      if (index < lines.length) index += 1;
      const block = document.createElement("div");
      block.className = "markdown-code";
      const header = document.createElement("div");
      header.className = "markdown-code-header";
      const label = document.createElement("div");
      label.className = "markdown-code-language";
      label.textContent = language || "code";
      const copyButton = document.createElement("button");
      copyButton.type = "button";
      copyButton.className = "markdown-copy-button";
      copyButton.textContent = "复制";
      copyButton.addEventListener("click", async () => {
        await copyText(codeLines.join("\n"), copyButton);
      });
      header.append(label, copyButton);
      const pre = document.createElement("pre");
      pre.textContent = codeLines.join("\n");
      block.append(header, pre);
      container.append(block);
      continue;
    }

    const heading = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (heading) {
      const element = document.createElement("div");
      element.className = `markdown-heading markdown-heading-${heading[1]?.length ?? 1}`;
      appendInlineMarkdown(element, heading[2] ?? "");
      container.append(element);
      index += 1;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const list = document.createElement("ul");
      while (index < lines.length) {
        const itemLine = (lines[index] ?? "").trim();
        const itemMatch = /^[-*]\s+(.+)$/.exec(itemLine);
        if (!itemMatch) break;
        const item = document.createElement("li");
        appendInlineMarkdown(item, itemMatch[1] ?? "");
        list.append(item);
        index += 1;
      }
      container.append(list);
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const list = document.createElement("ol");
      while (index < lines.length) {
        const itemLine = (lines[index] ?? "").trim();
        const itemMatch = /^\d+[.)]\s+(.+)$/.exec(itemLine);
        if (!itemMatch) break;
        const item = document.createElement("li");
        appendInlineMarkdown(item, itemMatch[1] ?? "");
        list.append(item);
        index += 1;
      }
      container.append(list);
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quote = document.createElement("blockquote");
      const quoteLines: string[] = [];
      while (index < lines.length && (lines[index] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[index] ?? "").trim().replace(/^>\s?/, ""));
        index += 1;
      }
      appendInlineMarkdown(quote, quoteLines.join(" "));
      container.append(quote);
      continue;
    }

    const paragraphLines = [trimmed];
    index += 1;
    while (index < lines.length) {
      const next = (lines[index] ?? "").trim();
      if (!next || isMarkdownBlockStart(next)) break;
      paragraphLines.push(next);
      index += 1;
    }
    const paragraph = document.createElement("p");
    appendInlineMarkdown(paragraph, paragraphLines.join(" "));
    container.append(paragraph);
  }
}

function isMarkdownBlockStart(line: string): boolean {
  return (
    line.startsWith("```") ||
    /^#{1,4}\s+/.test(line) ||
    /^[-*]\s+/.test(line) ||
    /^\d+[.)]\s+/.test(line) ||
    line.startsWith(">")
  );
}

function appendInlineMarkdown(container: HTMLElement, text: string) {
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)/g;
  let position = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > position) container.append(document.createTextNode(text.slice(position, index)));
    const token = match[0] ?? "";
    if (token.startsWith("`")) {
      const code = document.createElement("code");
      code.textContent = token.slice(1, -1);
      container.append(code);
    } else {
      const strong = document.createElement("strong");
      strong.textContent = token.slice(2, -2);
      container.append(strong);
    }
    position = index + token.length;
  }
  if (position < text.length) container.append(document.createTextNode(text.slice(position)));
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
    inspectorRow("最近活动", formatRelativeTime(info.updatedAt)),
    inspectorRow("会话 ID", shortSessionId(info.id), true),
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
          toolInput: truncate(compactJSON(data.args)),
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
          existing.toolOutput = truncate(result);
          existing.duration = formatDuration(existing.time, event.time);
          existing.time = event.time;
        } else {
          items.push({
            kind: "tool",
            title: "工具",
            toolName: stringValue(data.toolName) || "未知工具",
            toolState: data.isError === true ? "error" : "done",
            text: "执行完成",
            toolOutput: truncate(result),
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
  return `${path.slice(0, 18)}…${path.slice(-23)}`;
}

function singleLine(text: string, max: number): string {
  const value = text.replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

async function copyText(text: string, button: HTMLButtonElement) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "已复制";
  } catch {
    button.textContent = "复制失败";
  }
  window.setTimeout(() => {
    button.textContent = "复制";
  }, 1400);
}

function resizePromptInput() {
  promptInput.style.height = "0px";
  promptInput.style.height = `${Math.min(promptInput.scrollHeight, 180)}px`;
}

function updateCreateButtonState() {
  createButton.disabled = projectPathInput.value.trim().length === 0;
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
      return "就绪";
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

function formatDuration(start: string, end: string): string {
  const startTime = Date.parse(start);
  const endTime = Date.parse(end);
  if (Number.isNaN(startTime) || Number.isNaN(endTime) || endTime < startTime) return "";
  const milliseconds = endTime - startTime;
  if (milliseconds < 1000) return `${milliseconds} 毫秒`;
  const seconds = milliseconds / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} 秒`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} 分 ${Math.floor(seconds % 60)} 秒`;
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "未知";
  return date.toLocaleString([], { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function formatRelativeTime(value: string): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return "未知";
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 10) return "刚刚";
  if (seconds < 60) return `${seconds} 秒前`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return formatDateTime(value);
}

function shortSessionId(id: string): string {
  if (id.length <= 12) return id;
  return `${id.slice(0, 6)}…${id.slice(-4)}`;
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
