export type SlashCommand = {
  name: string;
  description: string;
  argumentHint?: string;
};

export type SlashCommandQuery = {
  start: number;
  end: number;
  query: string;
};

export type SlashCommandCompletion = {
  text: string;
  cursor: number;
};

export const piSlashCommands: readonly SlashCommand[] = [
  { name: "settings", description: "打开设置" },
  { name: "model", description: "选择模型", argumentHint: "<provider/model>" },
  { name: "tree", description: "浏览会话分支" },
  { name: "thinking", description: "设置思考强度", argumentHint: "<level>" },
  { name: "scoped-models", description: "配置模型循环列表" },
  { name: "export", description: "导出会话" },
  { name: "import", description: "导入 JSONL 会话" },
  { name: "share", description: "分享会话" },
  { name: "bug", description: "准备错误报告", argumentHint: "<description>" },
  { name: "copy", description: "复制上一条 Agent 消息" },
  { name: "name", description: "设置会话名称" },
  { name: "session", description: "显示会话信息" },
  { name: "changelog", description: "显示更新日志" },
  { name: "hotkeys", description: "显示键盘快捷键" },
  { name: "fork", description: "创建会话分叉" },
  { name: "clone", description: "复制当前会话" },
  { name: "trust", description: "保存项目信任决定" },
  { name: "login", description: "配置模型服务登录", argumentHint: "<provider>" },
  { name: "logout", description: "移除模型服务登录" },
  { name: "new", description: "创建新会话" },
  { name: "compact", description: "压缩当前上下文" },
  { name: "resume", description: "恢复其他会话" },
  { name: "reload", description: "重新加载 Pi 资源" },
  { name: "quit", description: "退出 Pi" },
];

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
    const score = fuzzyScore(normalizedQuery, command.name.toLowerCase());
    if (score !== null) matches.push({ command, score });
  }
  matches.sort((a, b) => a.score - b.score);
  return matches.map((match) => match.command);
}

export function completeSlashCommand(
  text: string,
  query: SlashCommandQuery,
  command: SlashCommand,
): SlashCommandCompletion {
  const before = text.slice(0, query.start);
  const after = text.slice(query.end);
  const insertion = `/${command.name} `;
  return {
    text: `${before}${insertion}${after}`,
    cursor: before.length + insertion.length,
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
