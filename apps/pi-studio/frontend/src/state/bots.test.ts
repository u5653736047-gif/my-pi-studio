import type { AgentPreset } from "../models/preset";
import type { Session } from "../models/session";
import { buildBotRoster, buildBotViewModel, botIdentityFor, botMatches, draftBotIdentity, filterBotGroups } from "./bots";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertDeepEqual(actual: unknown, expected: unknown, message: string): void {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) {
    throw new Error(`${message}: expected ${right}, got ${left}`);
  }
}

const presets: AgentPreset[] = [
  { id: "p-review", name: "审校", tools: ["read", "grep"], createdAt: "", updatedAt: "" },
];

function makeSession(id: string, name: string, updatedAt: string, state = "running", extra: Partial<Session> = {}): Session {
  return {
    id,
    name,
    projectPath: "D:/demo",
    state,
    hasUserMessages: true,
    model: "",
    runtime: "",
    createdAt: updatedAt,
    updatedAt,
    ...extra,
  };
}

const latest = "2026-12-22T12:00:00.000Z";
const middle = "2026-12-22T11:00:00.000Z";
const earlier = "2026-12-22T10:00:00.000Z";

const idleSession = makeSession("s-idle", "小派", latest, "running", { presetName: "总控" });
const workingSession = makeSession("s-working", "码匠", middle, "busy", { presetName: "实现" });
const errorSession = makeSession("s-error", "审校", middle, "error", { tools: ["grep", "read"] });
const stoppingSession = makeSession("s-stopping", "停一下", earlier, "stopping", { presetName: "实现" });
const startingSession = makeSession("s-starting", "启动", earlier, "starting", { presetName: "实现" });
const unnamed = makeSession("s-unnamed", "  ", earlier, "running");

assertEqual(buildBotViewModel(idleSession, presets).status, "idle", "running maps to idle");
assertEqual(buildBotViewModel(idleSession, presets).statusLabel, "空闲", "idle label");
assertEqual(buildBotViewModel(workingSession, presets).status, "working", "busy maps to working");
assertEqual(buildBotViewModel(workingSession, presets).statusLabel, "工作中", "working label");
assertEqual(buildBotViewModel(stoppingSession, presets).status, "working", "stopping maps to working");
assertEqual(buildBotViewModel(startingSession, presets).status, "working", "starting maps to working");
assertEqual(buildBotViewModel(errorSession, presets).status, "error", "error maps to error");
assertEqual(buildBotViewModel(errorSession, presets).statusLabel, "需处理", "error label");
assertEqual(buildBotViewModel(idleSession, presets, "error").status, "error", "error attention marks error");
assertEqual(buildBotViewModel(idleSession, presets, "unread").unread, true, "unread attention sets dot");
assertEqual(buildBotViewModel(idleSession, presets, "none").unread, false, "no attention clears dot");
assertEqual(buildBotViewModel(workingSession, presets, "unread").unread, true, "working bot can still show unread");

assertEqual(buildBotViewModel(idleSession, presets).role, "总控", "stored preset name is the role");
assertEqual(buildBotViewModel(errorSession, presets).role, "审校", "matching preset becomes role");
assertEqual(buildBotViewModel(unnamed, presets).role, "默认工具", "default tool set maps to default preset label");
assertEqual(buildBotViewModel(unnamed, presets).name, "未命名 Bot", "blank name falls back");
assertEqual(buildBotViewModel(idleSession, presets).id, idleSession.id, "bot id is primary session id");
assertDeepEqual(botIdentityFor("stable"), botIdentityFor("stable"), "avatar identity is deterministic");
assertEqual(botIdentityFor("stable").tone.length > 0, true, "avatar has a tone");

const roster = buildBotRoster(
  [idleSession, workingSession, errorSession, stoppingSession, startingSession],
  presets,
  (session) => session.id === "s-idle" ? "unread" : "none",
);
assertEqual(roster.total, 5, "roster counts every bot");
assertEqual(roster.bots.map((bot) => bot.id).join(","), "s-idle,s-working,s-error,s-stopping,s-starting", "bots sort by updated time");
assertDeepEqual(roster.groups.map((group) => group.name), ["总控", "审校", "实现"], "groups follow latest member time");
assertEqual(roster.groups[2]?.bots.length, 3, "same role forms one group");
assertEqual(roster.bots[0]?.unread, true, "roster passes attention");
assertEqual(roster.bots[1]?.role, "实现", "roster resolves role");

const filteredByName = filterBotGroups(roster.groups, "码匠");
assertEqual(filteredByName.length, 1, "search by name narrows groups");
assertEqual(filteredByName[0]?.bots[0]?.id, "s-working", "search finds bot name");
const filteredByRole = filterBotGroups(roster.groups, "审校");
assertEqual(filteredByRole.length, 1, "search by role narrows groups");
assertEqual(filteredByRole[0]?.bots[0]?.id, "s-error", "search finds role");
assertEqual(filterBotGroups(roster.groups, "不存在").length, 0, "unmatched search returns empty");
assertEqual(filterBotGroups(roster.groups, "  ").length, roster.groups.length, "blank query keeps groups");
assertEqual(botMatches({ name: "码匠", role: "实现" }, "实现"), true, "botMatches checks role");
assertEqual(botMatches({ name: "码匠", role: "实现" }, "小派"), false, "botMatches rejects unrelated query");

const draft = draftBotIdentity("D:/demo", "调研");
assertEqual(draft.name, "新 Bot", "draft bot name");
assertEqual(draft.role, "调研", "draft bot role");
assertEqual(draft.status, "idle", "draft bot is idle");
assertEqual(draftBotIdentity("D:/demo", "").role, "通用", "draft role falls back");

console.log("bot roster tests passed");
