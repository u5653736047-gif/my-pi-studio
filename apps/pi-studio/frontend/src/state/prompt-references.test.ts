import {
  canAddReferences,
  clampReferenceText,
  maxReferenceBytes,
  maxReferenceLines,
  mergePromptReferences,
  referenceLabel,
  referencePromptLines,
  selectionToReference,
  utf8Length,
} from "./prompt-references";
import type { PromptReference } from "../models/prompt-reference";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertTrue(value: boolean, message: string): void {
  if (!value) throw new Error(message);
}

const text = "one\ntwo\nthree\nfour\n";

const multiLine = selectionToReference({
  path: "D:\\repo\\src\\a.ts",
  relativePath: "src/a.ts",
  text,
  from: 4,
  to: 13,
  language: "typescript",
});
assertTrue(multiLine !== null, "turns a selection into a reference");
assertEqual(multiLine!.startLine, 2, "starts at the first selected line");
assertEqual(multiLine!.endLine, 3, "ends at the last selected line");
assertEqual(multiLine!.text, "two\nthree", "keeps the selected text");
assertEqual(multiLine!.truncated, false, "keeps a short selection whole");
assertEqual(referenceLabel(multiLine!), "a.ts:2-3", "labels a range");

const singleLine = selectionToReference({
  path: "D:\\repo\\src\\a.ts",
  relativePath: "src/a.ts",
  text,
  from: 4,
  to: 7,
  language: "typescript",
});
assertEqual(singleLine!.startLine, 2, "a selection inside one line starts there");
assertEqual(singleLine!.endLine, 2, "a selection inside one line ends there");
assertEqual(referenceLabel(singleLine!), "a.ts:2", "labels a single line");

assertEqual(
  selectionToReference({ path: "D:\\repo\\a.ts", relativePath: "a.ts", text, from: 4, to: 4, language: "ts" }),
  null,
  "an empty selection makes no reference",
);

const long = clampReferenceText(Array.from({ length: maxReferenceLines + 50 }, (_, index) => `line ${index}`).join("\n"));
assertEqual(long.truncated, true, "clips a selection with too many lines");
assertEqual(long.originalLines, maxReferenceLines + 50, "reports the lines before clipping");
assertEqual(long.text.split("\n").length, maxReferenceLines, "keeps the first lines");

const heavy = clampReferenceText("a".repeat(maxReferenceBytes + 100));
assertEqual(heavy.truncated, true, "clips a selection that is too large");
assertTrue(utf8Length(heavy.text) <= maxReferenceBytes, "stays within the byte limit");

const merged = mergePromptReferences([multiLine!], [multiLine!, singleLine!]);
assertEqual(merged.length, 2, "drops a reference that is already there");

const chunk = "x".repeat(20 * 1024);
const big: PromptReference[] = [0, 1, 2, 3].map((index) => ({
  id: `id-${index}`,
  path: "D:\\repo\\a.ts",
  relativePath: "a.ts",
  startLine: index + 1,
  endLine: index + 1,
  text: chunk,
  truncated: false,
  originalLines: 1,
  language: "ts",
}));
assertEqual(canAddReferences([big[0]!], big.slice(1, 3)), true, "allows references within the total limit");
assertEqual(canAddReferences(big.slice(0, 3), big.slice(3)), false, "refuses references beyond the total limit");

const noted: PromptReference = {
  ...multiLine!,
  note: "这里有 bug",
  unsaved: true,
  truncated: true,
  originalLines: 400,
};
const lines = referencePromptLines([noted]);
assertEqual(lines[0], "引用：", "starts the reference section");
assertEqual(lines[1], "- D:\\repo\\src\\a.ts:2-3", "names the file and the lines");
assertEqual(lines[2], "```typescript", "opens a fence with the language");
assertEqual(lines[3], "two\nthree", "inlines the selected text");
assertEqual(lines[4], "```", "closes the fence");
assertEqual(lines[5], "（未保存的修改）", "marks unsaved text");
assertEqual(lines[6], "（已截断，原选区 400 行）", "marks a clipped selection");
assertEqual(lines[7], "备注：这里有 bug", "carries the note");
assertEqual(referencePromptLines([]).length, 0, "makes no section without references");

const plain = selectionToReference({
  path: "D:\\repo\\src\\a.ts",
  relativePath: "src/a.ts",
  text,
  from: 4,
  to: 13,
  language: "typescript",
})!;
assertEqual(plain.id, "d:\\repo\\src\\a.ts:2-3", "names a reference by file and lines");
assertEqual(plain.note, undefined, "carries no note when none was written");

const first = selectionToReference({ ...{ path: plain.path, relativePath: plain.relativePath, text, from: 4, to: 13, language: "typescript" }, note: "  这里要改  " })!;
assertEqual(first.note, "这里要改", "carries the note the user wrote");
assertTrue(first.id !== plain.id, "a note makes its own reference");

const second = selectionToReference({ ...{ path: plain.path, relativePath: plain.relativePath, text, from: 4, to: 13, language: "typescript" }, note: "另一处" })!;
assertTrue(second.id !== first.id, "two notes on one range stay two references");
assertEqual(mergePromptReferences([first], [first, second]).length, 2, "merges both notes");

const blank = selectionToReference({ ...{ path: plain.path, relativePath: plain.relativePath, text, from: 4, to: 13, language: "typescript" }, note: "   " })!;
assertEqual(blank.id, plain.id, "an empty note leaves the reference as it was");
