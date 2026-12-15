import type { Session } from "../models/session";
import {
  SessionStore,
  formatRelativeTime,
  groupSessionsByWorkspace,
  listWorkspaceOptions,
  newSessionWorkspacePath,
  sessionWorkspaceKey,
  startupSessions,
  workspaceName,
} from "./sessions";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function makeSession(id: string, projectPath: string, updatedAt: string): Session {
  return {
    id,
    name: id,
    projectPath,
    state: "running",
    hasUserMessages: true,
    model: "",
    runtime: "",
    createdAt: updatedAt,
    updatedAt,
  };
}

const groups = groupSessionsByWorkspace([
  makeSession("old-alpha", "D:/CODE/alpha", "2026-12-03T10:00:00.000Z"),
  makeSession("new-beta", "D:/CODE/beta", "2026-12-03T12:00:00.000Z"),
  makeSession("new-alpha", "D:/CODE/alpha", "2026-12-03T11:00:00.000Z"),
]);

assertEqual(groups.length, 2, "workspace group count");
assertEqual(groups[0]?.name, "beta", "workspace group order");
assertEqual(groups[1]?.name, "alpha", "second workspace group");
assertEqual(groups[1]?.sessions.map((info) => info.id).join(","), "new-alpha,old-alpha", "session order in workspace");

assertEqual(workspaceName("D:/CODE/my-pi-studio/"), "my-pi-studio", "slash workspace name");
assertEqual(workspaceName("D:\\CODE\\my-pi-studio"), "my-pi-studio", "backslash workspace name");
assertEqual(workspaceName(""), "未知工作区", "empty workspace name");
assertEqual(
  sessionWorkspaceKey("D:/CODE/My-Pi-Studio/"),
  sessionWorkspaceKey("D:\\CODE\\my-pi-studio"),
  "workspace key normalization",
);

const now = Date.parse("2026-12-03T12:00:00.000Z");
assertEqual(formatRelativeTime("2026-12-03T11:59:40.000Z", now), "刚刚", "relative seconds");
assertEqual(formatRelativeTime("2026-12-03T11:48:00.000Z", now), "12 分钟前", "relative minutes");
assertEqual(formatRelativeTime("2026-12-03T09:00:00.000Z", now), "3 小时前", "relative hours");
assertEqual(formatRelativeTime("2026-12-02T10:00:00.000Z", now), "昨天", "relative yesterday");
assertEqual(formatRelativeTime("2026-12-01T10:00:00.000Z", now), "2 天前", "relative days");
assertEqual(formatRelativeTime(new Date(2026, 10, 1).toISOString(), now), "11月1日", "old date in current year");
assertEqual(formatRelativeTime(new Date(2025, 10, 1).toISOString(), now), "2025年11月1日", "old date in previous year");

const workspaceSessions = [
  makeSession("old-workspace", "D:/CODE/old", "2026-12-03T10:00:00.000Z"),
  makeSession("new-workspace", "D:/CODE/new", "2026-12-03T12:00:00.000Z"),
];
const selectedWorkspace = makeSession("selected-workspace", "D:/CODE/selected", "2026-12-03T09:00:00.000Z");
assertEqual(
  newSessionWorkspacePath(workspaceSessions, selectedWorkspace),
  "D:/CODE/selected",
  "new session uses selected workspace",
);
assertEqual(
  newSessionWorkspacePath(workspaceSessions, undefined),
  "D:/CODE/new",
  "new session uses latest workspace",
);
assertEqual(
  newSessionWorkspacePath(workspaceSessions, makeSession("selected-empty", "", "2026-12-03T13:00:00.000Z")),
  "D:/CODE/new",
  "new session ignores empty selected workspace",
);
assertEqual(
  newSessionWorkspacePath([], undefined),
  "",
  "new session without sessions has no workspace",
);

const draftWorkspaceOptions = listWorkspaceOptions(workspaceSessions, "D:/CODE/draft");
assertEqual(
  draftWorkspaceOptions.map((option) => option.projectPath).join(","),
  "D:/CODE/draft,D:/CODE/new,D:/CODE/old",
  "workspace options put a new draft workspace first",
);
assertEqual(draftWorkspaceOptions[0]?.name, "draft", "workspace option uses the directory name");

const existingWorkspaceOptions = listWorkspaceOptions(workspaceSessions, "D:\\CODE\\new\\");
assertEqual(
  existingWorkspaceOptions.map((option) => option.projectPath).join(","),
  "D:/CODE/new,D:/CODE/old",
  "workspace options do not duplicate the current workspace",
);

const createdOnlySessions = [
  {
    ...makeSession("updated-empty", "D:/CODE/updated-empty", ""),
    createdAt: "2026-12-03T10:00:00.000Z",
  },
  {
    ...makeSession("created-only", "D:/CODE/created-only", ""),
    createdAt: "2026-12-03T11:00:00.000Z",
  },
];
assertEqual(
  newSessionWorkspacePath(createdOnlySessions, undefined),
  "D:/CODE/created-only",
  "new session uses creation time when update time is empty",
);

const removalStore = new SessionStore();
removalStore.replaceAll([
  makeSession("remove-one", "D:/CODE/remove", "2026-12-03T10:00:00.000Z"),
  makeSession("remove-two", "D:/CODE/remove", "2026-12-03T11:00:00.000Z"),
]);
removalStore.remove("remove-one");
assertEqual(removalStore.list().map((session) => session.id).join(","), "remove-two", "SessionStore removes a session");
removalStore.remove("missing");
assertEqual(removalStore.list().length, 1, "SessionStore ignores a missing removal");

const startupNow = Date.parse("2026-12-15T12:00:00.000Z");
const startupInput = [
  makeSession("too-old", "D:/CODE/startup", "2026-12-14T11:59:59.999Z"),
  makeSession("boundary", "D:/CODE/startup", "2026-12-14T12:00:00.000Z"),
  makeSession("recent-1", "D:/CODE/startup", "2026-12-15T08:00:00.000Z"),
  makeSession("recent-2", "D:/CODE/startup", "2026-12-15T09:00:00.000Z"),
  makeSession("recent-3", "D:/CODE/startup", "2026-12-15T10:00:00.000Z"),
  makeSession("recent-4", "D:/CODE/startup", "2026-12-15T11:00:00.000Z"),
  makeSession("recent-5", "D:/CODE/startup", "2026-12-15T11:30:00.000Z"),
  makeSession("recent-6", "D:/CODE/startup", "2026-12-15T11:59:00.000Z"),
  makeSession("invalid-time", "D:/CODE/startup", "not-a-date"),
];
const startupResult = startupSessions(startupInput, startupNow);
assertEqual(
  startupResult.map((session) => session.id).join(","),
  "recent-6,recent-5,recent-4,recent-3,recent-2",
  "startup sessions keep only the newest five from the last 24 hours",
);
assertEqual(startupInput[0]?.id, "too-old", "startup filter does not reorder the input");
const startupBoundary = startupSessions(
  [makeSession("boundary-only", "D:/CODE/startup", "2026-12-14T12:00:00.000Z")],
  startupNow,
);
assertEqual(startupBoundary.length, 1, "startup sessions include a session updated exactly 24 hours ago");
assertEqual(startupSessions([], startupNow).length, 0, "startup sessions handle an empty list");
assertEqual(
  startupSessions(
    [
      makeSession("old-enough", "D:/CODE/startup", "2026-12-01T00:00:00.000Z"),
      makeSession("recent-k", "D:/CODE/startup", "2026-12-15T11:00:00.000Z"),
      makeSession("recent-j", "D:/CODE/startup", "2026-12-15T10:00:00.000Z"),
    ],
    startupNow,
  ).map((session) => session.id).join(","),
  "recent-k,recent-j",
  "startup sessions keep every recent session when there are at most five",
);

const listStore = new SessionStore();
listStore.replaceAll(startupInput);
assertEqual(
  listStore.list().map((session) => session.id).join(","),
  "recent-6,recent-5,recent-4,recent-3,recent-2,recent-1,boundary,too-old,invalid-time",
  "session list keeps every session in updated order even when only some are active",
);
const listGroups = groupSessionsByWorkspace(listStore.list());
assertEqual(
  listGroups[0]?.sessions.map((session) => session.id).join(","),
  "recent-6,recent-5,recent-4,recent-3,recent-2,recent-1,boundary,too-old,invalid-time",
  "workspace grouping keeps every session",
);

console.log("sessions state tests passed");
