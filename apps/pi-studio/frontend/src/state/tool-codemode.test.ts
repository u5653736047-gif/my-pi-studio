import {
  CODEMODE_SCRIPT_PREVIEW_LINES,
  codemodePresentation,
  formatCodemodeCost,
  isCodemodeTool,
} from "./tool-codemode";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
}

function assertTrue(value: boolean, message: string): void {
  if (!value) throw new Error(message);
}

assertEqual(isCodemodeTool("codemode"), true, "detects codemode tool");
assertEqual(isCodemodeTool("bash"), false, "rejects non-codemode tool");
assertEqual(
  codemodePresentation({ name: "bash", argumentsText: '{"command":"ls"}', output: "", details: undefined }),
  undefined,
  "returns undefined for non-codemode tools",
);

const longLines = [
  '// @options: {"timeoutMs": 30000, "maxOutputTokens": 4000}',
  "",
  'const entries = await tools.ls({ path: "." });',
  'const pkg = await tools.read({ path: "D:/CODE/my-pi-studio/package.json", offset: 1, limit: 20 });',
  'const hits = await tools.grep({ pattern: "toolFileSummary", path: "D:/CODE/my-pi-studio/apps" });',
  "const files = entries.split('\\n').filter(Boolean);",
  "const summary = { count: files.length, hasPkg: Boolean(pkg) };",
  "console.log(summary);",
  "const extra1 = hits.length;",
  "const extra2 = extra1 + 1;",
  "return { summary, extra2 };",
];

const rich = codemodePresentation(
  {
    name: "codemode",
    argumentsText: JSON.stringify({ code: longLines.join("\n") }),
    output: [
      "Script completed",
      "Wall time 0.4 seconds",
      "Output:",
      "line 1",
      "line 2",
      "line 3",
      "line 4",
      "line 5",
      "line 6",
      "line 7",
      "line 8",
      "line 9",
      "line 10",
    ].join("\n"),
    details: {
      calls: [
        { id: "cm-1/1", name: "ls", args: '{"path":"D:/CODE/my-pi-studio/apps"}', status: "ok", durationMs: 3 },
        { id: "cm-1/2", name: "read", args: '{"path":"D:/CODE/my-pi-studio/package.json","offset":1,"limit":20}', status: "ok", durationMs: 4 },
        { id: "cm-1/3", name: "grep", args: '{"pattern":"toolFileSummary","path":"D:/CODE/my-pi-studio/apps"}', status: "error", durationMs: 9, error: "bad regex" },
        { id: "cm-1/models.classify/1", name: "models.classify", args: "openai/gpt-4o-mini", status: "ok", durationMs: 320, cost: 0.0024 },
      ],
      fullOutputPath: "C:\\Temp\\pi-codemode-123.txt",
    },
  },
  "D:\\CODE\\my-pi-studio",
);

if (!rich || !rich.script || !rich.output) throw new Error("missing rich codemode presentation");
assertEqual(rich.script.optionsSummary, "timeout 30s · maxOutput 4000", "extracts @options directive into compact summary");
assertEqual(rich.script.totalLines, 9, "counts script lines after stripping @options directive");
assertEqual(rich.script.previewLines.length, CODEMODE_SCRIPT_PREVIEW_LINES, "caps script preview to 6 lines");
assertEqual(rich.script.hiddenLines, 3, "tracks hidden script line count");
assertEqual(rich.script.truncated, true, "marks long script truncated");
assertEqual(rich.inferredTools.join(","), "ls,read,grep", "infers unique called tool names from script");
assertEqual(rich.calls.length, 4, "parses all nested calls from details");
assertEqual(rich.calls[0]?.argsSummary, "apps", "formats nested ls path relative to workspace");
assertEqual(rich.calls[1]?.argsSummary, "package.json (L1-20)", "formats nested read path with line range");
assertEqual(rich.calls[2]?.argsSummary, "/toolFileSummary/ · apps", "formats nested grep pattern and relative path");
assertEqual(rich.calls[2]?.error, "bad regex", "keeps nested call error text");
assertEqual(rich.calls[3]?.argsSummary, "openai/gpt-4o-mini", "keeps plain non-JSON model args");
assertEqual(rich.fullOutputPath, "C:\\Temp\\pi-codemode-123.txt", "preserves spilled fullOutputPath");
assertEqual(formatCodemodeCost(rich.totalCost ?? 0), "$0.0024", "formats sub-cent model cost");
assertEqual(rich.output.totalLines, 10, "strips Script completed boilerplate header before counting output lines");
assertEqual(rich.output.truncated, true, "truncates output longer than preview limit");
assertEqual(rich.output.hiddenLines, 2, "counts hidden output lines");
assertEqual(rich.headerSummary, "4 次调用（1 失败） · 9 行脚本", "builds concise header summary with failure count");

const minified = codemodePresentation({
  name: "codemode",
  argumentsText: JSON.stringify({ code: `const x = "${"a".repeat(260)}"; return x;` }),
  output: "",
  details: undefined,
});
if (!minified?.script) throw new Error("missing minified script presentation");
assertEqual(minified.script.totalLines, 1, "keeps single-line script line count");
assertEqual(minified.script.truncated, true, "truncates single ultra-long line in preview");
assertTrue((minified.script.previewLines[0]?.length ?? 0) <= 140, "bounds preview line length");

const preparing = codemodePresentation({
  name: "codemode",
  argumentsText: '{"code": "const a = 1',
  output: "",
  details: undefined,
});
if (!preparing) throw new Error("missing preparing presentation");
assertEqual(preparing.script, undefined, "does not dump invalid partial JSON as script");
assertEqual(preparing.headerSummary, "", "keeps empty header summary while preparing");

const merged = codemodePresentation(
  {
    name: "codemode",
    argumentsText: JSON.stringify({ code: 'await tools.edit({ path: "a.ts", oldText: "1", newText: "2" });' }),
    output: "",
    details: {
      calls: [
        { id: "cm-m/1", name: "edit", args: '{"path":"a.ts"}', status: "ok", durationMs: 5 },
        { id: "cm-m/?", name: "read", args: '{"path":"b.ts"}', status: "running" },
        { id: "cm-m/models.classify/1", name: "models.classify", args: "openai/gpt-4o-mini", status: "ok", durationMs: 90, cost: 0.0012 },
      ],
    },
    nestedTools: [
      {
        kind: "tool",
        id: "cm-m-nested-1",
        order: 0,
        revision: 1,
        toolCallId: "cm-m/1",
        parentToolCallId: "cm-m",
        name: "edit",
        argumentsText: JSON.stringify({ path: "D:/CODE/my-pi-studio/a.ts", oldText: "const a = 1;", newText: "const a = 2;" }),
        output: "ok",
        status: "completed",
        isError: false,
        durationMs: 5,
      },
      {
        kind: "tool",
        id: "cm-m-nested-2",
        order: 1,
        revision: 1,
        toolCallId: "cm-m/2",
        parentToolCallId: "cm-m",
        name: "read",
        argumentsText: JSON.stringify({ path: "D:/CODE/my-pi-studio/b.ts" }),
        output: "",
        status: "running",
        isError: false,
      },
      {
        kind: "tool",
        id: "cm-m-nested-3",
        order: 2,
        revision: 1,
        toolCallId: "cm-m/3",
        parentToolCallId: "cm-m",
        name: "ls",
        argumentsText: JSON.stringify({ path: "." }),
        output: "a.ts",
        status: "completed",
        isError: false,
        durationMs: 2,
      },
    ],
  },
  "D:\\CODE\\my-pi-studio",
);
if (!merged) throw new Error("missing merged presentation");
assertEqual(merged.calls.length, 4, "merges detail calls with extra nested tool blocks");
assertEqual(merged.calls[0]?.toolBlock?.toolCallId, "cm-m/1", "matches nested tool block by exact id");
assertEqual(merged.calls[1]?.toolBlock?.toolCallId, "cm-m/2", "matches in-flight /? call to running nested tool block");
assertEqual(merged.calls[2]?.toolBlock, undefined, "keeps models.classify call without toolBlock");
assertEqual(merged.calls[3]?.toolBlock?.toolCallId, "cm-m/3", "appends unmatched nested tool blocks");

console.log("tool codemode tests passed");
