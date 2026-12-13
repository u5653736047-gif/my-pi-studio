/** A note the user wrote about a selection in one file. The offsets index
 * the document text as it was when the note was written; the quote lets the
 * note follow the text when the file changes. */
export type FileAnnotation = {
  id: string;
  from: number;
  to: number;
  quote: string;
  note: string;
  /** True once the note was written into the composer. */
  added: boolean;
};

export type ResolvedAnchor = {
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  /** True when the quoted text is gone from the file. */
  stale: boolean;
};

/** Characters of quoted text one card shows. */
const maxQuotePreview = 180;

function countLineBreaks(text: string): number {
  let count = 0;
  for (let index = text.indexOf("\n"); index >= 0; index = text.indexOf("\n", index + 1)) count += 1;
  return count;
}

/** First and last line of a range in the text, 1-based and inclusive. */
export function rangeLines(text: string, from: number, to: number): { startLine: number; endLine: number } {
  const startLine = countLineBreaks(text.slice(0, from)) + 1;
  const selected = text.slice(from, to);
  const breaks = countLineBreaks(selected);
  const endLine = startLine + (selected.endsWith("\n") ? Math.max(breaks - 1, 0) : breaks);
  return { startLine, endLine };
}

/** Finds the annotation in the current text. The stored offsets win while they
 * still hold the quote; otherwise the copy of the quote nearest to the stored
 * offset does. A quote that is gone leaves the note stale. */
export function resolveAnnotationAnchor(text: string, annotation: FileAnnotation): ResolvedAnchor {
  const length = text.length;
  const from = Math.min(Math.max(annotation.from, 0), length);
  const to = Math.min(Math.max(annotation.to, from), length);
  if (text.slice(from, to) === annotation.quote) {
    return { from, to, ...rangeLines(text, from, to), stale: false };
  }
  if (annotation.quote.length > 0) {
    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    let index = text.indexOf(annotation.quote);
    while (index >= 0) {
      const distance = Math.abs(index - annotation.from);
      if (distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
      index = text.indexOf(annotation.quote, index + 1);
    }
    if (best >= 0) {
      const end = best + annotation.quote.length;
      return { from: best, to: end, ...rangeLines(text, best, end), stale: false };
    }
  }
  return { from, to, ...rangeLines(text, from, to), stale: true };
}

/** Short label for a card, such as "a.ts:12-20". */
export function annotationRefLabel(path: string, startLine: number, endLine: number): string {
  const parts = path.replaceAll("\\", "/").split("/").filter((part) => part.length > 0);
  const name = parts.at(-1) ?? path;
  const range = startLine === endLine ? `${startLine}` : `${startLine}-${endLine}`;
  return `${name}:${range}`;
}

/** The quote as a card shows it: one line of collapsed spaces, clipped. */
export function annotationQuotePreview(quote: string): string {
  return quote.trim().replace(/\s+/g, " ").slice(0, maxQuotePreview);
}
