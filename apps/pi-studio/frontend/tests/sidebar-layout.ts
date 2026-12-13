import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/noto-sans-sc";
import "../src/styles/index.css";
import { createConversationView } from "../src/components/conversation-view/conversation-view";
import { createSessionList } from "../src/components/session-list/session-list";
import { createRightSidebar } from "../src/components/right-sidebar/right-sidebar";
import type { ConversationEntry } from "../src/state/conversation";
import type { Session } from "../src/models/session";
import { RightSidebarStore, type RightSidebarDataSource } from "../src/state/right-sidebar-store";
import { rightSidebarAvailableWidth } from "../src/state/right-sidebar";

const noop = () => {};
const session: Session = {
  id: "test", name: "侧栏检查", projectPath: "D:/fixture", state: "running",
  hasUserMessages: true, model: "", runtime: "", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
};
const paragraph = "侧栏展开时，浏览器根据可用宽度调整中文和 English mixed text 的换行。会话需要保持阅读位置。";
const entries: ConversationEntry[] = [];
for (let index = 0; index < 40; index++) {
  const round = { id: `round-${index}`, status: "completed" as const };
  entries.push({ kind: "user", id: `user-${index}`, revision: 1, time: session.createdAt, text: `检查消息 ${index}`, round });
  entries.push({
    kind: "assistant", id: `assistant-${index}`, revision: 1, time: session.createdAt,
    status: "completed", stopReason: "stop", errorMessage: "", round,
    blocks: [
      ...(index === 0 ? [{ kind: "thinking" as const, id: "thinking-0", order: 0, revision: 1, text: paragraph.repeat(20), streaming: false, redacted: false }] : []),
      { kind: "text", id: `text-${index}`, order: 1, revision: 1, streaming: false,
      text: `## 检查 ${index}\n\n${paragraph.repeat(12)}\n\n- 保留阅读位置\n- 保留文件内容\n\n\`\`\`typescript\nconst value = 1;\n\`\`\`` }],
  });
}

const shell = document.createElement("div");
shell.className = "app-shell";
const body = document.createElement("div");
body.className = "app-body";
const rail = document.createElement("div");
rail.style.cssText = "flex:0 0 48px;background:var(--bg-soft)";
const workspace = document.createElement("main");
workspace.className = "workspace";
workspace.dataset.mode = "conversation";
const conversation = createConversationView();
const list = createSessionList({ onCreate: noop, onCreateInWorkspace: noop, onPickWorkspace: noop, onSelect: noop, onRename: noop, onFork: noop, onDelete: noop });
workspace.append(conversation.element);
body.append(rail, list.element, workspace);
shell.append(body);
document.body.append(shell);
list.render([session], session.id);
conversation.render({ session, entries });

const file = { path: "example.ts", size: 16, text: "const value = 1;", binary: false, truncated: false, modTime: 1 };
const source: RightSidebarDataSource = {
  gitStatus: async () => ({ repository: false, ahead: 0, behind: 0, added: 0, removed: 0, changes: [] }),
  gitDiff: async () => ({ path: "", diff: "", truncated: false, binary: false }),
  gitHistory: async () => ({ repository: false, commits: [] }),
  gitCommitFiles: async () => [],
  listWorkspaceFiles: async () => ({ root: session.projectPath, git: false, paths: [file.path], truncated: false }),
  readWorkspaceFile: async () => file,
  writeWorkspaceFile: async () => ({ path: file.path, size: file.size, modTime: 2, conflict: false }),
  pickWorkspaceFile: async () => file.path,
  readExternalFile: async () => file,
  probeBrowserPage: async (url) => ({ url, title: "测试页面", frameable: true }),
  probeLocalPage: async () => ({ url: "", baseUrl: "", title: "", exists: false, modTime: 0 }),
};
const store = new RightSidebarStore(source, { open: true, width: 360, view: "changes", gitMode: "changes" });
const callbacks = {
  onFullscreenChange: (value: boolean) => store.setFullscreen(value),
  onWidth: (value: number) => store.setWidth(value),
  onCollapse: () => store.close(),
  onDirtyChange: (path: string, dirty: boolean) => store.setDirty(path, dirty),
  resolvePath: (path: string) => store.workspaceFilePath(path),
};
const right = createRightSidebar(new Proxy(callbacks, {
  get: (target, key) => Reflect.get(target, key) ?? noop,
}) as Parameters<typeof createRightSidebar>[0], {
  width: () => store.displayedWidth(),
  measureAvailable: () => rightSidebarAvailableWidth(workspace.clientWidth, right.element.offsetWidth),
});
body.append(right.element);
store.subscribe(() => right.render(store.snapshot()));
store.setProjectPath(session.projectPath);
right.render(store.snapshot());
new ResizeObserver(() => {
  store.setAvailableWidth(rightSidebarAvailableWidth(workspace.clientWidth, right.element.offsetWidth));
}).observe(workspace);

const sidebarTest = {
  ready: false, list, store, conversation, entries, session,
  toggle(side: "left" | "right") {
    if (side === "left") list.toggleCollapsed();
    else if (store.snapshot().open) store.close();
    else store.toggleView(store.snapshot().view);
  },
  appendText() {
    const entry = entries.at(-1);
    if (entry?.kind !== "assistant" || entry.blocks[0]?.kind !== "text") throw new Error("missing text entry");
    entry.revision++;
    entry.status = "streaming";
    if (entry.round) entry.round.status = "active";
    entry.blocks[0].revision++;
    entry.blocks[0].streaming = true;
    entry.blocks[0].text += "\n\n新增内容".repeat(120);
    conversation.render({ session, entries });
  },
};
declare global {
  interface Window { sidebarTest: typeof sidebarTest }
}
window.sidebarTest = sidebarTest;
await document.fonts.ready;
sidebarTest.ready = true;
