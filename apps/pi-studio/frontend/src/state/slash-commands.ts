export type ComposerSlashCommandId = "file" | "folder";
export type AppSlashCommandId = "model" | "compact" | "stop" | "new" | "settings";
export type SkillSlashCommandId = `skill:${string}`;
export type SlashCommandId = ComposerSlashCommandId | AppSlashCommandId | SkillSlashCommandId;

export type SlashCommandRequirement = "readySession" | "busySession";

export type SlashCommand = {
  id: SlashCommandId;
  description: string;
  requirement?: SlashCommandRequirement;
  insertText?: string;
};

export type SlashCommandSkill = {
  name: string;
  description: string;
};

export type SlashCommandContext = {
  hasReadySession: boolean;
  hasBusySession: boolean;
  skills?: readonly SlashCommandSkill[];
};

export type SlashCommandQuery = {
  start: number;
  end: number;
  query: string;
};

export type SlashCommandRemoval = {
  text: string;
  cursor: number;
};

export const guiSlashCommands: readonly SlashCommand[] = [
  { id: "file", description: "添加文件附件" },
  { id: "folder", description: "添加文件夹附件" },
  { id: "model", description: "打开模型选择器" },
  { id: "compact", description: "压缩当前上下文", requirement: "readySession" },
  { id: "stop", description: "停止当前运行", requirement: "busySession" },
  { id: "new", description: "创建新会话" },
  { id: "settings", description: "打开设置" },
];

export function availableSlashCommands(context: SlashCommandContext): SlashCommand[] {
  const commands = guiSlashCommands.filter((command) => {
    if (command.requirement === "readySession") return context.hasReadySession;
    if (command.requirement === "busySession") return context.hasBusySession;
    return true;
  });
  const skills = (context.skills ?? []).map((skill): SlashCommand => ({
    id: `skill:${skill.name}`,
    description: skill.description,
    insertText: `/skill:${skill.name} `,
  }));
  return [...commands, ...skills];
}

export function findSlashCommandQuery(text: string, cursor: number): SlashCommandQuery | null {
  const boundedCursor = Math.max(0, Math.min(cursor, text.length));
  const beforeCursor = text.slice(0, boundedCursor);
  const lineStart = beforeCursor.lastIndexOf("\n") + 1;
  const lineBeforeCursor = beforeCursor.slice(lineStart);
  const match = /^(\s*)\/(\S*)$/.exec(lineBeforeCursor);
  if (!match) return null;

  const query = match[2] ?? "";
  const start = lineStart + (match[1] ?? "").length;
  const rest = text.slice(boundedCursor);
  const whitespaceIndex = rest.search(/\s/);
  const end = whitespaceIndex < 0 ? text.length : boundedCursor + whitespaceIndex;
  return { start, end, query };
}

export function filterSlashCommands(
  commands: readonly SlashCommand[],
  query: string,
): SlashCommand[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return [...commands];

  const matches: { command: SlashCommand; score: number }[] = [];
  for (const command of commands) {
    const score = fuzzyScore(normalizedQuery, command.id);
    if (score !== null) matches.push({ command, score });
  }
  matches.sort((a, b) => a.score - b.score);
  return matches.map((match) => match.command);
}

export function removeSlashCommand(text: string, query: SlashCommandQuery): SlashCommandRemoval {
  const before = text.slice(0, query.start);
  const after = text.slice(query.end);
  return {
    text: `${before}${after}`,
    cursor: before.length,
  };
}

function fuzzyScore(query: string, text: string): number | null {
  if (query.length > text.length) return null;

  const positions: number[] = [];
  let searchFrom = 0;
  for (const character of query) {
    const index = text.indexOf(character, searchFrom);
    if (index < 0) return null;
    positions.push(index);
    searchFrom = index + 1;
  }

  let score = scorePositions(text, positions);
  for (let start = text.indexOf(query); start >= 0; start = text.indexOf(query, start + 1)) {
    score = Math.min(score, scorePositions(text, positions.map((_, index) => start + index)));
  }
  if (query === text) score -= 100;
  return score;
}

function scorePositions(text: string, positions: readonly number[]): number {
  let score = 0;
  let lastMatchIndex = -1;
  let consecutiveMatches = 0;

  for (const index of positions) {
    if (lastMatchIndex === index - 1) {
      consecutiveMatches += 1;
      score -= consecutiveMatches * 5;
    } else {
      consecutiveMatches = 0;
      if (lastMatchIndex >= 0) score += (index - lastMatchIndex - 1) * 2;
    }
    const previous = text[index - 1] ?? "";
    if (index === 0 || /[\s\-_./:]/.test(previous)) score -= 10;
    score += index * 0.1;
    lastMatchIndex = index;
  }
  return score;
}
