import {
  diffLines,
  fileBaseName,
  isFileChangeTool,
  toRelativeDisplayPath,
  toolFileChange,
  toolFileSummary,
} from "./tool-file-change";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
}

const write = toolFileChange({
  name: "write",
  argumentsText: JSON.stringify({ path: "src/a.ts", content: ["one", "two"].join(String.fromCharCode(10)) }),
});
if (!write) throw new Error("missing write change");
assertEqual(write.path, "src/a.ts", "write keeps path");
assertEqual(write.added, 2, "write counts added lines");
assertEqual(write.removed, 0, "write has no removed lines");
assertEqual(write.operations[0]?.type, "add", "write lines are additions");

const edit = toolFileChange({
  name: "edit",
  argumentsText: JSON.stringify({
    path: "src/b.ts",
    edits: [{ oldText: ["const a = 1;", "keep"].join(String.fromCharCode(10)), newText: ["const a = 2;", "keep"].join(String.fromCharCode(10)) }],
  }),
});
if (!edit) throw new Error("missing edit change");
assertEqual(edit.added, 1, "edit counts added lines");
assertEqual(edit.removed, 1, "edit counts removed lines");
assertEqual(edit.operations.map((operation) => operation.type).join(","), "remove,add,context", "edit diff interleaves changes");

const legacy = toolFileChange({
  name: "edit",
  argumentsText: JSON.stringify({ file_path: "src/c.ts", oldText: "a", newText: "b" }),
});
if (!legacy) throw new Error("missing legacy edit change");
assertEqual(legacy.path, "src/c.ts", "legacy edit supports file_path");

const diff = diffLines(["a", "b"].join(String.fromCharCode(10)), ["a", "c"].join(String.fromCharCode(10)));
assertEqual(diff.map((operation) => operation.type).join(","), "context,remove,add", "diff keeps shared context");

const readSummary = toolFileSummary(
  {
    name: "read",
    argumentsText: JSON.stringify({ path: "D:/CODE/my-pi-studio/apps/pi-studio/frontend/src/app.ts", offset: 1, limit: 20 }),
  },
  "D:\\CODE\\my-pi-studio",
);
if (!readSummary) throw new Error("missing read summary");
assertEqual(readSummary.target.fileName, "app.ts", "read summary extracts basename");
assertEqual(readSummary.target.relativePath, "apps\\pi-studio\\frontend\\src\\app.ts", "read summary converts workspace path to relative");
assertEqual(readSummary.diff, undefined, "read summary has no diff counts");
assertEqual(readSummary.change, undefined, "read summary has no file change");

const editSummary = toolFileSummary(
  {
    name: "edit",
    argumentsText: JSON.stringify({
      path: "D:/CODE/project/competition/ppt-build/build.mjs",
      oldText: "a\nb\nc\nd",
      newText: "1\n2\n3\n4",
    }),
  },
  "D:\\CODE\\project",
);
if (!editSummary) throw new Error("missing edit summary");
assertEqual(editSummary.target.fileName, "build.mjs", "edit summary extracts basename");
assertEqual(editSummary.target.relativePath, "competition\\ppt-build\\build.mjs", "edit summary computes nested relative path");
assertEqual(editSummary.diff?.added, 4, "edit summary counts added lines");
assertEqual(editSummary.diff?.removed, 4, "edit summary counts removed lines");

const writeSummary = toolFileSummary(
  {
    name: "write",
    argumentsText: JSON.stringify({ filePath: "D:/CODE/single-dst.txt", content: "hello" }),
  },
  "D:\\CODE",
);
if (!writeSummary) throw new Error("missing write summary");
assertEqual(writeSummary.target.fileName, "single-dst.txt", "write summary supports filePath key");
assertEqual(writeSummary.target.relativePath, "single-dst.txt", "write summary computes root-level relative path");
assertEqual(writeSummary.diff?.added, 1, "write summary counts added lines");
assertEqual(writeSummary.diff?.removed, 0, "write summary keeps zero removed count");

const noOpEditSummary = toolFileSummary(
  {
    name: "edit",
    argumentsText: JSON.stringify({ path: "src/same.ts", oldText: "same", newText: "same" }),
  },
  "D:\\CODE\\project",
);
if (!noOpEditSummary) throw new Error("missing no-op edit summary");
assertEqual(noOpEditSummary.diff, undefined, "no-op edit hides empty diff counts");

assertEqual(
  toolFileSummary({ name: "bash", argumentsText: JSON.stringify({ command: "ls" }) }, "D:\\CODE"),
  undefined,
  "bash is not a single-file tool",
);
assertEqual(
  toolFileSummary({ name: "ls", argumentsText: JSON.stringify({ path: "src" }) }, "D:\\CODE"),
  undefined,
  "ls is not a single-file tool",
);
assertEqual(
  toolFileSummary({ name: "grep", argumentsText: JSON.stringify({ path: "src/a.ts", pattern: "foo" }) }, "D:\\CODE"),
  undefined,
  "grep is not a single-file tool",
);

assertEqual(isFileChangeTool("write"), true, "write is a file change tool");
assertEqual(isFileChangeTool("edit"), true, "edit is a file change tool");
assertEqual(isFileChangeTool("read"), false, "read is not a file change tool");

assertEqual(fileBaseName("D:/CODE/single-dst.txt"), "single-dst.txt", "fileBaseName handles forward slashes");
assertEqual(fileBaseName("competition\\ppt-build\\build.mjs"), "build.mjs", "fileBaseName handles backslashes");
assertEqual(
  toRelativeDisplayPath("d:/code/my-pi-studio/src/a.ts", "D:\\CODE\\my-pi-studio\\"),
  "src\\a.ts",
  "Windows relative path matches case-insensitively with trailing separator",
);
assertEqual(
  toRelativeDisplayPath("D:\\CODE\\my-pi-studio-extra\\a.ts", "D:\\CODE\\my-pi-studio"),
  "..\\my-pi-studio-extra\\a.ts",
  "relative path avoids directory prefix trap",
);
assertEqual(
  toRelativeDisplayPath("D:\\CODE\\single-dst.txt", "D:\\CODE\\my-pi-studio"),
  "..\\single-dst.txt",
  "relative path handles sibling files outside workspace on same drive",
);
assertEqual(
  toRelativeDisplayPath("C:\\Windows\\system.ini", "D:\\CODE\\my-pi-studio"),
  "C:\\Windows\\system.ini",
  "cross-drive Windows path falls back to original path",
);
assertEqual(
  toRelativeDisplayPath("/home/user/repo/src/index.ts", "/home/user/repo"),
  "src/index.ts",
  "POSIX relative path computes child path",
);
assertEqual(
  toRelativeDisplayPath("./src/components/view.ts", "D:\\CODE\\my-pi-studio"),
  "src/components/view.ts",
  "already-relative path strips leading dot segment",
);
assertEqual(
  toRelativeDisplayPath("D:\\CODE\\my-pi-studio\\apps\\..\\AGENTS.md", "D:\\CODE\\my-pi-studio"),
  "AGENTS.md",
  "dot-dot segments collapse before computing relative path",
);

console.log("tool file change tests passed");
