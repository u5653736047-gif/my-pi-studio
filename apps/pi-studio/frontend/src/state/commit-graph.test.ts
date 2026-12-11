import {
  COMMIT_LANE_GAP,
  COMMIT_LANE_OFFSET,
  COMMIT_ROW_HEIGHT,
  COMMIT_ROW_MIDDLE,
  commitGraphLaneCount,
  commitGraphWidth,
  commitLaneX,
  layoutCommitGraph,
} from "./commit-graph";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

assertEqual(COMMIT_ROW_HEIGHT, 46, "row height");
assertEqual(COMMIT_ROW_MIDDLE, 23, "row middle");
assertEqual(COMMIT_LANE_GAP, 14, "lane gap");
assertEqual(COMMIT_LANE_OFFSET, 9, "lane offset");
assertEqual(commitLaneX(0), 9, "first lane x");
assertEqual(commitLaneX(2), 37, "third lane x");
assertEqual(commitGraphWidth(1), 18, "width of one lane");
assertEqual(commitGraphWidth(3), 46, "width of three lanes");
assertEqual(commitGraphWidth(0), 18, "width of no lane");

const linear = layoutCommitGraph([
  { hash: "c", parents: ["b"] },
  { hash: "b", parents: ["a"] },
  { hash: "a", parents: [] },
]);
assertEqual(linear.map((row) => row.lane).join(","), "0,0,0", "keeps a linear history on one lane");
assertEqual(linear[1]?.paths.join("|"), "M9 0V23|M9 23V46", "draws the line through a row that waits for a commit");
assertEqual(linear[0]?.paths.join("|"), "M9 23V46", "starts the first row at its own commit");
assertEqual(linear[2]?.paths.join("|"), "M9 0V23", "ends the line at a root commit");
assertEqual(commitGraphLaneCount(linear), 1, "counts one lane for a linear history");

const merge = layoutCommitGraph([
  { hash: "m", parents: ["a", "b"] },
  { hash: "a", parents: ["root"] },
  { hash: "b", parents: ["root"] },
  { hash: "root", parents: [] },
]);
assertEqual(merge.map((row) => row.lane).join(","), "0,0,1,0", "puts the second parent on a new lane");
assertEqual(merge[3]?.paths.length, 2, "merges both lanes into the root commit");
assertEqual(merge[0]?.pathLanes.join(","), "0,1", "names the lane of the trunk and of the branch");
assertEqual(merge[1]?.pathLanes.join(","), "0,0,1", "names the lane of every line in a row");
assertEqual(merge[3]?.pathLanes.join(","), "0,1", "names the lanes that merge into the root commit");
assertEqual(commitGraphLaneCount(merge), 2, "counts two lanes for a merge");

const branch = layoutCommitGraph([
  { hash: "h1", parents: ["p1"] },
  { hash: "h2", parents: ["p2"] },
  { hash: "p1", parents: [] },
  { hash: "p2", parents: [] },
]);
assertEqual(branch.map((row) => row.lane).join(","), "0,1,0,1", "keeps two independent lanes");
assertEqual(commitGraphLaneCount(branch), 2, "counts two independent lanes");

const fork = layoutCommitGraph([
  { hash: "tip", parents: ["left", "right"] },
  { hash: "left", parents: ["base"] },
  { hash: "right", parents: ["base"] },
  { hash: "base", parents: [] },
]);
assertEqual(fork[1]?.paths.includes("M9 0V23"), true, "draws the lane that waits for the first parent");
assertEqual(fork[2]?.paths.includes("M9 0V46"), true, "carries the first parent lane through the second row");
assertEqual(fork[3]?.paths.some((path) => path.includes("C")), true, "curves the second parent lane into the merge base");
assertEqual(commitGraphLaneCount(fork), 2, "counts two lanes for a fork");

assertEqual(layoutCommitGraph([]).length, 0, "handles an empty history");

console.log("commit graph tests passed");
