import { loadDefaultSimplifiedChineseParser, type Parser } from "budoux";

const hanPattern = /\p{Script=Han}/u;
const nonBreakingSpace = "\u00A0";

let simplifiedChineseParser: Parser | null = null;

function chineseParser(): Parser {
  if (!simplifiedChineseParser) {
    simplifiedChineseParser = loadDefaultSimplifiedChineseParser();
  }
  return simplifiedChineseParser;
}

export function hasHanCharacters(text: string): boolean {
  return hanPattern.test(text);
}

export function segmentChineseHeading(text: string): string[] {
  if (!text) return [];
  if (!hasHanCharacters(text)) return [text];
  const chunks = chineseParser().parse(text).filter((chunk) => chunk.length > 0);
  return chunks.length > 0 ? chunks : [text];
}

export function joinNonBreakingPairs(text: string): string {
  return text
    .replace(/— (?=\S)/g, `—${nonBreakingSpace}`)
    .replace(
      /(\d[\d.,]*[kKMGT]?) (token\/s|tokens|KB|MB|GB|ms|px|次|个|条|行|项|处)(?![A-Za-z0-9])/g,
      `$1${nonBreakingSpace}$2`,
    );
}

export type OverflowTooltipInput = {
  text: string;
  isTruncated: boolean;
  existingTitle: string | null;
  isAutoTitle: boolean;
};

export type OverflowTooltipDecision =
  | { action: "set"; title: string }
  | { action: "clear" }
  | { action: "keep" };

export function resolveOverflowTooltip(input: OverflowTooltipInput): OverflowTooltipDecision {
  const trimmed = input.text.trim();
  if (input.existingTitle && !input.isAutoTitle) {
    return { action: "keep" };
  }
  if (input.isTruncated && trimmed.length > 0) {
    return { action: "set", title: trimmed };
  }
  if (!input.isTruncated && input.isAutoTitle) {
    return { action: "clear" };
  }
  return { action: "keep" };
}
