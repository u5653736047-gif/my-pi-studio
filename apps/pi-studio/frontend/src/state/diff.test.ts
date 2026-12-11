import { parseUnifiedDiff } from "./diff";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

const diff = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -10,4 +10,5 @@ export function run() {",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 3;",
  "+const c = 4;",
  " return a + b;",
  "\\ No newline at end of file",
  "@@ -40,2 +41,2 @@",
  "-old tail",
  "+new tail",
].join("\n");

const lines = parseUnifiedDiff(diff);
assertEqual(lines.length, 10, "keeps hunk headers and content lines only");
assertEqual(lines[0]?.kind, "hunk", "starts with the first hunk header");
assertEqual(lines[0]?.text, "@@ -10,4 +10,5 @@ export function run() {", "keeps the hunk header text");
assertEqual(lines[1]?.number, "10", "numbers the first context line with the new file");
assertEqual(lines[2]?.kind, "remove", "detects a removed line");
assertEqual(lines[2]?.number, "11", "numbers a removed line with the old file");
assertEqual(lines[2]?.text, "const b = 2;", "drops the marker from a removed line");
assertEqual(lines[3]?.kind, "add", "detects an added line");
assertEqual(lines[3]?.number, "11", "numbers the first added line with the new file");
assertEqual(lines[4]?.number, "12", "continues numbering added lines");
assertEqual(lines[5]?.number, "13", "continues numbering context lines");
assertEqual(lines[6]?.marker, "\\", "keeps the no-newline marker");
assertEqual(lines[7]?.kind, "hunk", "detects the second hunk header");
assertEqual(lines[8]?.number, "40", "restarts numbering from the second hunk");
assertEqual(lines[9]?.number, "41", "numbers the second hunk with the new file");

assertEqual(parseUnifiedDiff("").length, 0, "handles an empty diff");
assertEqual(parseUnifiedDiff("diff --git a/a b/a\n--- a/a\n+++ b/a\n").length, 0, "skips content before the first hunk");
assertEqual(parseUnifiedDiff("@@ -1 +1 @@\r\n-a\r\n+b\r\n")[1]?.text, "a", "handles carriage returns");

console.log("diff tests passed");
