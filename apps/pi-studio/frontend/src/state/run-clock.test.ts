import { formatRunElapsed, formatRunElapsedWords, RunClock } from "./run-clock";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

assertEqual(formatRunElapsed(0), "0:00", "zero elapsed");
assertEqual(formatRunElapsed(42_000), "0:42", "seconds only");
assertEqual(formatRunElapsed(72_000), "1:12", "minutes and seconds");
assertEqual(formatRunElapsed(3_723_000), "1:02:03", "hours minutes and seconds");
assertEqual(formatRunElapsed(-5_000), "0:00", "negative elapsed clamps to zero");

assertEqual(formatRunElapsedWords(42_000), "42 秒", "seconds in words");
assertEqual(formatRunElapsedWords(72_000), "1 分 12 秒", "minutes and seconds in words");
assertEqual(formatRunElapsedWords(120_000), "2 分", "whole minutes in words");
assertEqual(formatRunElapsedWords(7_500_000), "2 小时 5 分", "hours in words");

const clock = new RunClock();
clock.sync([
  { id: "a", state: "busy" },
  { id: "b", state: "running" },
], 1_000);
assertEqual(clock.startedFor("a"), 1_000, "records the start of a busy session");
assertEqual(clock.startedFor("b"), undefined, "ignores sessions that are not busy");
assertEqual(clock.elapsedFor("a", 43_000), 42_000, "measures elapsed time");

clock.sync([
  { id: "a", state: "busy" },
  { id: "b", state: "running" },
], 50_000);
assertEqual(clock.startedFor("a"), 1_000, "keeps the original start while the run continues");

clock.sync([{ id: "a", state: "running" }], 60_000);
assertEqual(clock.startedFor("a"), undefined, "forgets a session that left the busy state");

clock.sync([{ id: "b", state: "busy" }], 70_000);
assertEqual(clock.startedFor("b"), 70_000, "starts a new run from scratch");
clock.sync([], 80_000);
assertEqual(clock.startedFor("b"), undefined, "forgets deleted sessions");

console.log("run clock state tests passed");
