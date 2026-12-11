import {
  hasHanCharacters,
  joinNonBreakingPairs,
  resolveOverflowTooltip,
  segmentChineseHeading,
} from "./typography";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

assertEqual(hasHanCharacters("模型配置"), true, "detects Chinese text");
assertEqual(hasHanCharacters("API Reference 123"), false, "does not flag ASCII as Chinese");

const zhSegments = segmentChineseHeading("在工作区配置文件中自动启用高质量排版规则");
assertEqual(zhSegments.length > 1, true, "splits Chinese heading into multiple word segments");
assertEqual(zhSegments.join(""), "在工作区配置文件中自动启用高质量排版规则", "preserves exact heading characters");

const enSegments = segmentChineseHeading("API Reference and Configuration");
assertEqual(enSegments.length, 1, "keeps pure English heading unsegmented");
assertEqual(enSegments[0], "API Reference and Configuration", "keeps pure English heading text intact");

assertEqual(segmentChineseHeading("").length, 0, "returns empty list for empty heading");

assertEqual(
  joinNonBreakingPairs("78.3 token/s"),
  "78.3\u00A0token/s",
  "joins number and token/s unit with non-breaking space",
);
assertEqual(
  joinNonBreakingPairs("128.4k / 200k tokens"),
  "128.4k / 200k\u00A0tokens",
  "joins compact token count and tokens unit with non-breaking space",
);
assertEqual(
  joinNonBreakingPairs("12.5 KB 与 3 个文件"),
  "12.5\u00A0KB 与 3\u00A0个文件",
  "joins KB and Chinese counter units with non-breaking space",
);
assertEqual(
  joinNonBreakingPairs("默认开发 — 适用于编码任务"),
  "默认开发 —\u00A0适用于编码任务",
  "joins em dash and following word with non-breaking space",
);

const setDecision = resolveOverflowTooltip({
  text: "  超长会话标题示例  ",
  isTruncated: true,
  existingTitle: null,
  isAutoTitle: false,
});
assertEqual(setDecision.action, "set", "sets tooltip when text is truncated");
if (setDecision.action === "set") {
  assertEqual(setDecision.title, "超长会话标题示例", "uses trimmed full text as tooltip");
}

const clearDecision = resolveOverflowTooltip({
  text: "短标题",
  isTruncated: false,
  existingTitle: "短标题",
  isAutoTitle: true,
});
assertEqual(clearDecision.action, "clear", "clears auto tooltip when element is no longer truncated");

const preserveAuthorTitle = resolveOverflowTooltip({
  text: "tokens.css",
  isTruncated: true,
  existingTitle: "D:\\CODE\\my-pi-studio\\tokens.css",
  isAutoTitle: false,
});
assertEqual(preserveAuthorTitle.action, "keep", "preserves explicit author title attribute");

const keepUntruncated = resolveOverflowTooltip({
  text: "短标题",
  isTruncated: false,
  existingTitle: null,
  isAutoTitle: false,
});
assertEqual(keepUntruncated.action, "keep", "does not attach tooltip when text fits");

console.log("typography state tests passed");
