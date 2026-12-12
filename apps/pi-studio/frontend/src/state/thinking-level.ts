/**
 * 思考强度档位和滑块位置之间的换算。
 * 滑块位置是 0 到 1 的比例，0 是最低档，1 是最高档。
 * 滑块拖动时可以是任意比例，松手才落到最近一档。
 */

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0;
  return Math.min(1, Math.max(0, ratio));
}

export function ratioForLevelIndex(index: number, count: number): number {
  if (count <= 1) return 0.5;
  return clampRatio(index / (count - 1));
}

export function levelIndexForRatio(ratio: number, count: number): number {
  if (count <= 1) return 0;
  return Math.round(clampRatio(ratio) * (count - 1));
}
