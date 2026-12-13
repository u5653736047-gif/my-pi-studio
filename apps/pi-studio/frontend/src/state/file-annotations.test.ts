import {
  annotationQuotePreview,
  annotationRefLabel,
  rangeLines,
  resolveAnnotationAnchor,
  type FileAnnotation,
} from "./file-annotations";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function annotation(overrides: Partial<FileAnnotation> = {}): FileAnnotation {
  return { id: "a1", from: 0, to: 0, quote: "", note: "", added: false, ...overrides };
}

const text = "one\ntwo\nthree\nfour\n";

const kept = resolveAnnotationAnchor(text, annotation({ from: 4, to: 13, quote: "two\nthree" }));
assertEqual(kept.stale, false, "keeps an anchor that still holds the quote");
assertEqual(kept.startLine, 2, "starts at the first selected line");
assertEqual(kept.endLine, 3, "ends at the last selected line");

const shifted = resolveAnnotationAnchor(
  "zero\n" + text,
  annotation({ from: 4, to: 13, quote: "two\nthree" }),
);
assertEqual(shifted.stale, false, "follows the quote after the file grew above it");
assertEqual(shifted.from, 9, "moves the anchor to the quote");
assertEqual(shifted.startLine, 3, "reports the new first line");
assertEqual(shifted.endLine, 4, "reports the new last line");

const nearest = resolveAnnotationAnchor(
  "two\nthree\nmid\ntwo\nthree\n",
  annotation({ from: 14, to: 23, quote: "two\nthree" }),
);
assertEqual(nearest.from, 14, "prefers the copy nearest to the stored offset");

const gone = resolveAnnotationAnchor(text, annotation({ from: 4, to: 13, quote: "missing text" }));
assertEqual(gone.stale, true, "marks a quote that is gone as stale");
assertEqual(gone.from, 4, "keeps the stored offset for a stale note");

const clipped = resolveAnnotationAnchor("abc", annotation({ from: 2, to: 9, quote: "c" }));
assertEqual(clipped.stale, false, "clamps an offset past the end of the text");
assertEqual(clipped.to, 3, "stops at the end of the text");

assertEqual(rangeLines(text, 4, 13).startLine, 2, "counts the line a range starts on");
assertEqual(rangeLines(text, 4, 13).endLine, 3, "counts the line a range ends on");
assertEqual(rangeLines(text, 0, 4).endLine, 1, "stops at the line before a trailing break");

assertEqual(annotationRefLabel("src/a.ts", 12, 20), "a.ts:12-20", "labels a range");
assertEqual(annotationRefLabel("src\\a.ts", 7, 7), "a.ts:7", "labels a single line");

assertEqual(annotationQuotePreview("  const a = 1;\n  const b = 2;  "), "const a = 1; const b = 2;", "flattens a quote");
assertEqual(annotationQuotePreview("x".repeat(400)).length, 180, "clips a long quote");

console.log("file annotations state tests passed");
