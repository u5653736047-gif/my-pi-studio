import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/noto-sans-sc";
import "../src/styles/index.css";
import { createBotList } from "../src/components/bot-list/bot-list";
import { createConversationView } from "../src/components/conversation-view/conversation-view";
import { createTopNavigation, type TopNavigationView } from "../src/components/top-navigation/top-navigation";
import type { Session } from "../src/models/session";
import { buildBotRoster } from "../src/state/bots";
import type { ConversationEntry } from "../src/state/conversation";

const noop = () => {};
const time = "2026-01-01T00:00:00Z";
const session: Session = {
  id: "test",
  name: "侧栏检查",
  projectPath: "D:/fixture",
  state: "running",
  hasUserMessages: true,
  presetName: "审校",
  model: "",
  runtime: "",
  createdAt: time,
  updatedAt: "2026-01-01T02:00:00Z",
};
const workingSession: Session = {
  id: "working",
  name: "实现 Bot",
  projectPath: "D:/fixture",
  state: "busy",
  hasUserMessages: true,
  presetName: "实现",
  model: "",
  runtime: "",
  createdAt: time,
  updatedAt: "2026-01-01T01:00:00Z",
};
const errorSession: Session = {
  id: "error",
  name: "修复 Bot",
  projectPath: "D:/fixture",
  state: "error",
  hasUserMessages: true,
  presetName: "实现",
  lastError: "命令失败",
  model: "",
  runtime: "",
  createdAt: time,
  updatedAt: "2026-01-01T00:30:00Z",
};
const sessions = [session, workingSession, errorSession];
const paragraph = "侧栏展开时，浏览器根据可用宽度调整中文和 English mixed text 的换行。会话需要保持阅读位置。";

const entries: ConversationEntry[] = [];
for (let index = 0; index < 40; index++) {
  const round = { id: `round-${index}`, status: "completed" as const };
  entries.push({ kind: "user", id: `user-${index}`, revision: 1, time: session.createdAt, text: `检查消息 ${index}`, round });
  entries.push({
    kind: "assistant",
    id: `assistant-${index}`,
    revision: 1,
    time: session.createdAt,
    status: "completed",
    stopReason: "stop",
    errorMessage: "",
    round,
    blocks: [
      ...(index === 0
        ? [
            {
              kind: "thinking" as const,
              id: "thinking-0",
              order: 0,
              revision: 1,
              text: "思考内容-不应显示".repeat(20),
              streaming: false,
              redacted: false,
            },
            {
              kind: "tool" as const,
              id: "tool-0",
              order: 1,
              revision: 1,
              toolCallId: "call-0",
              name: "read",
              argumentsText: "{\"path\":\"README.md\"}",
              output: "工具输出-不应显示".repeat(10),
              status: "completed" as const,
              isError: false,
            },
            {
              kind: "text" as const,
              id: "middle-0",
              order: 2,
              revision: 1,
              streaming: false,
              text: "中间输出-不应显示",
            },
          ]
        : []),
      {
        kind: "text",
        id: `text-${index}`,
        order: 10,
        revision: 1,
        streaming: false,
        text: `## 检查 ${index}\n\n${paragraph.repeat(12)}\n\n- 保留阅读位置\n- 保留文件内容\n\n\`\`\`typescript\nconst value = 1;\n\`\`\``,
      },
    ],
  });
}

const workingRound = { id: "working-round", status: "active" as const };
const workingEntries: ConversationEntry[] = [
  { kind: "user", id: "working-user", revision: 1, time: workingSession.createdAt, text: "开始实现", round: workingRound },
  {
    kind: "assistant",
    id: "working-assistant",
    revision: 1,
    time: workingSession.createdAt,
    status: "streaming",
    stopReason: "",
    errorMessage: "",
    round: workingRound,
    blocks: [
      {
        kind: "thinking",
        id: "working-thinking",
        order: 0,
        revision: 1,
        text: "运行中的思考-不应显示",
        streaming: true,
        redacted: false,
      },
      {
        kind: "text",
        id: "working-text",
        order: 1,
        revision: 1,
        text: "运行中的中间输出-不应显示",
        streaming: true,
      },
    ],
  },
];

const errorRound = { id: "error-round", status: "error" as const };
const errorEntries: ConversationEntry[] = [
  { kind: "user", id: "error-user", revision: 1, time: errorSession.createdAt, text: "运行修复", round: errorRound },
  {
    kind: "assistant",
    id: "error-assistant",
    revision: 1,
    time: errorSession.createdAt,
    status: "error",
    stopReason: "error",
    errorMessage: "命令失败",
    round: errorRound,
    blocks: [],
  },
];

let selectedId = session.id;
let createClicks = 0;

const shell = document.createElement("div");
shell.className = "app-shell";
const body = document.createElement("div");
body.className = "app-body";
const rail = document.createElement("div");
rail.style.cssText = "flex:0 0 48px;background:var(--bg-soft)";
const workspace = document.createElement("main");
workspace.className = "workspace";
workspace.dataset.mode = "conversation";
const conversation = createConversationView({ onRetry: noop });

let topNavigation!: TopNavigationView;
const botList = createBotList({
  onCreate() {
    createClicks += 1;
  },
  onSelect(sessionId) {
    selectBot(sessionId);
  },
  onCollapseChange(collapsed) {
    topNavigation.setBotsExpanded(!collapsed);
  },
});
topNavigation = createTopNavigation({
  onToggleBots: () => botList.toggleCollapsed(),
});
topNavigation.setBotsExpanded(!botList.isCollapsed());

workspace.append(conversation.element);
body.append(rail, botList.element, workspace);
shell.append(topNavigation.element, body);
document.body.append(shell);

function renderChrome(): void {
  const roster = buildBotRoster(sessions, []);
  const selectedBot = roster.bots.find((bot) => bot.id === selectedId);
  botList.render(roster, selectedId);
  topNavigation.render({
    bot: selectedBot
      ? {
          name: selectedBot.name,
          role: selectedBot.role,
          tone: selectedBot.tone,
          icon: selectedBot.icon,
          status: selectedBot.status,
          statusLabel: selectedBot.statusLabel,
        }
      : undefined,
  });
}

function renderConversation(): void {
  if (selectedId === workingSession.id) {
    const bot = buildBotRoster([workingSession], []).bots[0];
    conversation.render({ session: workingSession, entries: workingEntries, bot });
    return;
  }
  if (selectedId === errorSession.id) {
    const bot = buildBotRoster([errorSession], []).bots[0];
    conversation.render({ session: errorSession, entries: errorEntries, bot });
    return;
  }
  const bot = buildBotRoster([session], []).bots[0];
  conversation.render({ session, entries, bot });
}

function selectBot(id: string): void {
  if (!sessions.some((item) => item.id === id)) throw new Error(`unknown bot ${id}`);
  selectedId = id;
  renderConversation();
  renderChrome();
}

renderChrome();
renderConversation();

const sidebarTest = {
  ready: false,
  list: botList,
  conversation,
  entries,
  session,
  sessions,
  get selectedId() {
    return selectedId;
  },
  get createClicks() {
    return createClicks;
  },
  toggle() {
    botList.toggleCollapsed();
  },
  select(id: string) {
    selectBot(id);
  },
  appendRound() {
    if (selectedId !== session.id) throw new Error("select the primary bot first");
    const index = entries.length / 2;
    const round = { id: `round-${index}`, status: "completed" as const };
    entries.push({
      kind: "user",
      id: `user-${index}`,
      revision: 1,
      time: session.createdAt,
      text: `新增消息 ${index}`,
      round,
    });
    entries.push({
      kind: "assistant",
      id: `assistant-${index}`,
      revision: 1,
      time: session.createdAt,
      status: "completed",
      stopReason: "stop",
      errorMessage: "",
      round,
      blocks: [
        {
          kind: "text",
          id: `text-${index}`,
          order: 0,
          revision: 1,
          streaming: false,
          text: `新增内容 ${index}\n\n${paragraph.repeat(28)}`,
        },
      ],
    });
    renderConversation();
  },
};
declare global {
  interface Window { sidebarTest: typeof sidebarTest }
}
window.sidebarTest = sidebarTest;
await document.fonts.ready;
sidebarTest.ready = true;
