import type { AgentPreset } from "../models/preset";
import type { Session } from "../models/session";
import type { SessionAttention } from "./attention";
import { resolveSessionPresetName } from "./presets";
import { sortedSessions } from "./sessions";

export type BotStatus = "idle" | "working" | "error";

export type BotTone = "blue" | "violet" | "green" | "amber" | "rose" | "cyan";

export type BotAvatarIcon =
  | "sparkles"
  | "code"
  | "eye"
  | "search"
  | "message-square-text"
  | "list-tree";

export type BotIdentity = {
  name: string;
  role: string;
  tone: BotTone;
  icon: BotAvatarIcon;
  status: BotStatus;
  statusLabel: string;
};

export type BotViewModel = BotIdentity & {
  /** 映射到现有会话的主会话 ID。 */
  id: string;
  unread: boolean;
  updatedAt: number;
  session: Session;
};

export type BotGroup = {
  key: string;
  name: string;
  bots: BotViewModel[];
  latestTime: number;
};

export type BotRoster = {
  groups: BotGroup[];
  bots: BotViewModel[];
  total: number;
};

export const botAvatarPalette: readonly { tone: BotTone; icon: BotAvatarIcon }[] = [
  { tone: "blue", icon: "sparkles" },
  { tone: "violet", icon: "code" },
  { tone: "green", icon: "eye" },
  { tone: "amber", icon: "search" },
  { tone: "rose", icon: "message-square-text" },
  { tone: "cyan", icon: "list-tree" },
];

export const botStatusLabels: Readonly<Record<BotStatus, string>> = {
  idle: "空闲",
  working: "工作中",
  error: "需处理",
};

/** 由稳定的种子字符串推导头像配色与图标，刷新后保持一致。 */
export function botIdentityFor(seed: string): { tone: BotTone; icon: BotAvatarIcon } {
  let hash = 0x811c9dc5;
  for (const character of seed) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  const entry = botAvatarPalette[(hash >>> 0) % botAvatarPalette.length] ?? botAvatarPalette[0]!;
  return { tone: entry.tone, icon: entry.icon };
}

export function botStatus(session: Session, attention: SessionAttention): BotStatus {
  if (session.state === "error" || attention === "error") return "error";
  if (session.state === "busy" || session.state === "stopping" || session.state === "starting") {
    return "working";
  }
  return "idle";
}

export function botName(session: Session): string {
  return session.name.trim() || "未命名 Bot";
}

export function botRole(session: Session, presets: readonly AgentPreset[]): string {
  return resolveSessionPresetName(session, presets).trim() || "通用";
}

export function buildBotViewModel(
  session: Session,
  presets: readonly AgentPreset[],
  attention: SessionAttention = "none",
): BotViewModel {
  const status = botStatus(session, attention);
  const identity = botIdentityFor(session.id);
  return {
    id: session.id,
    name: botName(session),
    role: botRole(session, presets),
    tone: identity.tone,
    icon: identity.icon,
    status,
    statusLabel: botStatusLabels[status],
    unread: attention === "unread",
    updatedAt: sessionTime(session),
    session,
  };
}

/**
 * 第一阶段的映射假设：每个现有 Session 映射为一个 Bot，主会话就是它自己。
 * 角色取会话的 Agent 预设名称，按角色分组，按最近更新时间排序。
 */
export function buildBotRoster(
  sessions: Iterable<Session>,
  presets: readonly AgentPreset[],
  attentionFor?: (session: Session) => SessionAttention,
): BotRoster {
  const bots = sortedSessions(sessions).map((session) =>
    buildBotViewModel(session, presets, attentionFor?.(session) ?? "none"),
  );
  const groups = new Map<string, BotGroup>();
  for (const bot of bots) {
    let group = groups.get(bot.role);
    if (!group) {
      group = { key: bot.role, name: bot.role, bots: [], latestTime: 0 };
      groups.set(bot.role, group);
    }
    group.bots.push(bot);
    group.latestTime = Math.max(group.latestTime, bot.updatedAt);
  }
  return {
    bots,
    groups: [...groups.values()].sort(
      (a, b) => b.latestTime - a.latestTime || a.name.localeCompare(b.name, "zh-Hans-CN"),
    ),
    total: bots.length,
  };
}

export function draftBotIdentity(projectPath: string, role: string, name = "新 Bot"): BotIdentity {
  const identity = botIdentityFor(`draft:${projectPath}:${role}`);
  return {
    name,
    role: role.trim() || "通用",
    tone: identity.tone,
    icon: identity.icon,
    status: "idle",
    statusLabel: botStatusLabels.idle,
  };
}

export function botMatches(bot: Pick<BotViewModel, "name" | "role">, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return bot.name.toLowerCase().includes(needle) || bot.role.toLowerCase().includes(needle);
}

export function filterBotGroups(groups: readonly BotGroup[], query: string): BotGroup[] {
  if (!query.trim()) return [...groups];
  const filtered: BotGroup[] = [];
  for (const group of groups) {
    const bots = group.bots.filter((bot) => botMatches(bot, query));
    if (bots.length === 0) continue;
    filtered.push({ ...group, bots });
  }
  return filtered;
}

function sessionTime(session: Session): number {
  return Date.parse(session.updatedAt || session.createdAt || "") || 0;
}
