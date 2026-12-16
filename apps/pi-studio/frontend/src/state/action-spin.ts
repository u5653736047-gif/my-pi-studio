/**
 * 动作图标整圈旋转的纯逻辑。按下后从静止加速到巡航角速度，结束时减速到静止，
 * 并且总是停在整圈（360 度的整数倍）上。
 */

export const actionSpinMinTurnMs = 640;
export const actionSpinDegreesPerSecond = 600;
export const actionSpinEaseFraction = 0.18;

export type ActionSpinOptions = {
  minTurnMs?: number;
  degreesPerSecond?: number;
};

export type ActionSpinSample = {
  angle: number;
  done: boolean;
};

const epsilon = 1e-6;

export class ActionSpinMotion {
  private readonly easeMs: number;
  private readonly easeDegrees: number;
  private readonly degreesPerMs: number;
  private startTime: number | null = null;
  private stopTime: number | null = null;

  constructor(options: ActionSpinOptions = {}) {
    const minTurnMs = Math.max(1, options.minTurnMs ?? actionSpinMinTurnMs);
    const degreesPerSecond = Math.max(1, options.degreesPerSecond ?? actionSpinDegreesPerSecond);
    this.degreesPerMs = degreesPerSecond / 1000;
    this.easeMs = minTurnMs * actionSpinEaseFraction;
    this.easeDegrees = 0.5 * this.degreesPerMs * this.easeMs;
  }

  get active(): boolean {
    return this.startTime !== null && this.stopTime === null;
  }

  start(now: number): void {
    this.startTime = now;
    this.stopTime = null;
  }

  /** 第一次调用生效；之后重复调用不会改变结束时间。 */
  requestStop(now: number): void {
    if (this.startTime === null || this.stopTime !== null) return;
    this.stopTime = Math.max(now, this.startTime);
  }

  sample(now: number): ActionSpinSample {
    if (this.startTime === null) return { angle: 0, done: true };
    const elapsed = Math.max(0, now - this.startTime);
    if (this.stopTime === null) {
      return { angle: this.cruiseAngle(elapsed), done: false };
    }

    const stoppedAt = Math.max(0, this.stopTime - this.startTime);
    const angleAtStop = this.cruiseAngle(stoppedAt);
    const turns = Math.max(1, Math.ceil(angleAtStop / 360 - 1e-9));
    const target = turns * 360;
    const decelStartAngle = target - this.easeDegrees;

    let fromAngle = angleAtStop;
    let decelStartTime = stoppedAt;
    let decelDuration = 0;

    if (angleAtStop < decelStartAngle - epsilon) {
      // 离整圈还远：继续巡航，到最后一圈的最后 18% 再减速。
      fromAngle = decelStartAngle;
      decelStartTime = this.easeMs + (decelStartAngle - this.easeDegrees) / this.degreesPerMs;
      decelDuration = this.easeMs;
    } else {
      const remaining = target - angleAtStop;
      if (remaining <= epsilon) return { angle: target, done: true };
      decelDuration = (2 * remaining) / this.degreesPerMs;
    }

    if (elapsed <= decelStartTime) {
      return { angle: this.cruiseAngle(elapsed), done: false };
    }
    const progress = Math.min(1, (elapsed - decelStartTime) / Math.max(epsilon, decelDuration));
    const arc = target - fromAngle;
    return {
      angle: fromAngle + arc * (2 * progress - progress * progress),
      done: progress >= 1,
    };
  }

  /** 加速段加匀速段的转角。 */
  private cruiseAngle(elapsedMs: number): number {
    if (elapsedMs <= 0) return 0;
    if (elapsedMs <= this.easeMs) {
      return (0.5 * this.degreesPerMs * elapsedMs * elapsedMs) / this.easeMs;
    }
    return this.easeDegrees + this.degreesPerMs * (elapsedMs - this.easeMs);
  }
}
