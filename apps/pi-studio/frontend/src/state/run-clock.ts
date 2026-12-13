/** 记录每个会话进入运行中状态的时间，供顶栏和会话行浮层显示已用时间。 */

export type RunClockSession = {
  id: string;
  state: string;
};

const second = 1000;

/** 短格式，顶栏用：`0:42` 或 `1:02:03`。 */
export function formatRunElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / second));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (value: number): string => String(value).padStart(2, "0");
  if (hours > 0) return `${hours}:${two(minutes)}:${two(seconds)}`;
  return `${minutes}:${two(seconds)}`;
}

/** 长格式，会话行浮层用：`42 秒`、`1 分 12 秒`、`2 小时 5 分`。 */
export function formatRunElapsedWords(ms: number): string {
  const total = Math.max(0, Math.floor(ms / second));
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes > 0 ? `${hours} 小时 ${restMinutes} 分` : `${hours} 小时`;
}

export class RunClock {
  private readonly startedAt = new Map<string, number>();

  /** 记下刚进入运行中的会话，忘掉已经离开运行中和已经删除的会话。 */
  sync(sessions: readonly RunClockSession[], now = Date.now()): void {
    const alive = new Set<string>();
    for (const session of sessions) {
      alive.add(session.id);
      if (session.state !== "busy") {
        this.startedAt.delete(session.id);
        continue;
      }
      if (!this.startedAt.has(session.id)) this.startedAt.set(session.id, now);
    }
    for (const id of [...this.startedAt.keys()]) {
      if (!alive.has(id)) this.startedAt.delete(id);
    }
  }

  startedFor(sessionId: string): number | undefined {
    return this.startedAt.get(sessionId);
  }

  /** 运行中的会话返回已用毫秒数，其余返回 undefined。 */
  elapsedFor(sessionId: string, now = Date.now()): number | undefined {
    const started = this.startedAt.get(sessionId);
    return started === undefined ? undefined : Math.max(0, now - started);
  }
}
