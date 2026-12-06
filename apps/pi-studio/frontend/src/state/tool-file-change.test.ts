import { diffLines, toolFileChange } from "./tool-file-change";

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

console.log("tool file change tests passed");
