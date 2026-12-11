export type CommitGraphNode = {
  hash: string;
  parents: readonly string[];
};

export type CommitGraphRow = {
  hash: string;
  lane: number;
  /** SVG path data for the lines drawn in this row. */
  paths: string[];
  /** Lane each path runs on, in the same order as `paths`. */
  pathLanes: number[];
};

export const COMMIT_ROW_HEIGHT = 46;
export const COMMIT_ROW_MIDDLE = COMMIT_ROW_HEIGHT / 2;
export const COMMIT_LANE_GAP = 14;
export const COMMIT_LANE_OFFSET = 9;

export function commitLaneX(lane: number): number {
  return COMMIT_LANE_OFFSET + lane * COMMIT_LANE_GAP;
}

export function commitGraphWidth(laneCount: number): number {
  return COMMIT_LANE_OFFSET * 2 + Math.max(0, laneCount - 1) * COMMIT_LANE_GAP;
}

export function commitGraphLaneCount(rows: readonly CommitGraphRow[]): number {
  let count = 1;
  for (const row of rows) {
    count = Math.max(count, row.lane + 1);
    for (const path of row.paths) {
      for (const match of path.matchAll(/M(\d+(?:\.\d+)?) /g)) {
        const x = Number(match[1]);
        if (Number.isFinite(x)) count = Math.max(count, Math.round((x - COMMIT_LANE_OFFSET) / COMMIT_LANE_GAP) + 1);
      }
    }
  }
  return count;
}

/**
 * Lays out commits newest first. Every lane waits for one commit; a commit
 * takes the leftmost lane that waits for it, or starts a new lane. Lanes
 * that wait for the same commit merge into it, and extra parents branch
 * out into a free lane or join a lane that already waits for them.
 */
export function layoutCommitGraph(commits: readonly CommitGraphNode[]): CommitGraphRow[] {
  const lanes: (string | null)[] = [];
  const rows: CommitGraphRow[] = [];
  for (const commit of commits) {
    const paths: string[] = [];
    const pathLanes: number[] = [];
    const fresh: number[] = [];
    const waiting: number[] = [];
    for (let index = 0; index < lanes.length; index += 1) {
      if (lanes[index] === commit.hash) waiting.push(index);
    }

    let lane: number;
    if (waiting.length > 0) {
      lane = waiting[0] ?? 0;
      paths.push(vertical(lane, 0, COMMIT_ROW_MIDDLE));
      pathLanes.push(lane);
      for (const other of waiting.slice(1)) {
        paths.push(curve(other, 0, lane, COMMIT_ROW_MIDDLE));
        pathLanes.push(other);
        lanes[other] = null;
      }
    } else {
      lane = allocateLane(lanes);
      fresh.push(lane);
    }

    const [first, ...rest] = commit.parents;
    if (first !== undefined) {
      lanes[lane] = first;
      paths.push(vertical(lane, COMMIT_ROW_MIDDLE, COMMIT_ROW_HEIGHT));
      pathLanes.push(lane);
    } else {
      lanes[lane] = null;
    }

    for (const parent of rest) {
      const existing = lanes.findIndex((value) => value === parent);
      if (existing >= 0) {
        paths.push(curve(lane, COMMIT_ROW_MIDDLE, existing, COMMIT_ROW_HEIGHT));
        pathLanes.push(existing);
        continue;
      }
      const target = allocateLane(lanes);
      lanes[target] = parent;
      fresh.push(target);
      paths.push(curve(lane, COMMIT_ROW_MIDDLE, target, COMMIT_ROW_HEIGHT));
      pathLanes.push(target);
    }

    for (let index = 0; index < lanes.length; index += 1) {
      if (index === lane || lanes[index] === null || fresh.includes(index)) continue;
      paths.push(vertical(index, 0, COMMIT_ROW_HEIGHT));
      pathLanes.push(index);
    }

    rows.push({ hash: commit.hash, lane, paths, pathLanes });
  }
  return rows;
}

function allocateLane(lanes: (string | null)[]): number {
  const free = lanes.indexOf(null);
  if (free >= 0) return free;
  lanes.push(null);
  return lanes.length - 1;
}

function vertical(lane: number, from: number, to: number): string {
  return `M${commitLaneX(lane)} ${from}V${to}`;
}

function curve(fromLane: number, fromY: number, toLane: number, toY: number): string {
  const fromX = commitLaneX(fromLane);
  const toX = commitLaneX(toLane);
  const middle = (fromY + toY) / 2;
  return `M${fromX} ${fromY}C${fromX} ${middle} ${toX} ${middle} ${toX} ${toY}`;
}
