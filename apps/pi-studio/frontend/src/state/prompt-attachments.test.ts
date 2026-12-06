import {
  composePromptMessage,
  createPromptAttachment,
  mergePromptAttachments,
} from "./prompt-attachments";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertTrue(value: boolean, message: string): void {
  if (!value) throw new Error(message);
}

const file = createPromptAttachment("file", "C:\\repo\\docs\\需求说明.md");
assertEqual(file?.name, "需求说明.md", "uses the file name for a file attachment");
assertEqual(file?.path, "C:\\repo\\docs\\需求说明.md", "keeps the absolute file path");
assertEqual(createPromptAttachment("file", "docs\\需求说明.md"), null, "rejects a relative file path");
assertEqual(createPromptAttachment("folder", "  "), null, "rejects an empty folder path");

if (!file) throw new Error("file attachment was not created");
const folder = createPromptAttachment("folder", "D:\\素材 库\\");
if (!folder) throw new Error("folder attachment was not created");
assertEqual(folder.name, "素材 库", "uses the folder name without trailing separators");

const sameFileWithDifferentPathText = createPromptAttachment("file", "c:/REPO/docs/需求说明.md");
if (!sameFileWithDifferentPathText) throw new Error("equivalent file attachment was not created");
const merged = mergePromptAttachments([file], [sameFileWithDifferentPathText, folder, folder]);
assertEqual(merged.length, 2, "deduplicates equivalent attachments and input duplicates");
assertEqual(merged[0]?.id, file.id, "keeps the existing attachment first");
assertEqual(merged[1]?.id, folder.id, "keeps the new attachment after existing attachments");

const samePathAsFolder = createPromptAttachment("folder", file.path);
if (!samePathAsFolder) throw new Error("folder attachment with the same path was not created");
assertTrue(
  mergePromptAttachments([file], [samePathAsFolder]).length === 2,
  "allows the same path for different attachment kinds",
);

const message = "请总结这些材料。";
assertEqual(composePromptMessage(message, []), message, "returns the original message without attachments");

const composed = composePromptMessage(message, [folder, file]);
assertEqual(
  composed,
  [
    "用户添加了以下路径。需要查看内容时先读取这些路径。",
    "",
    "文件：",
    "- C:\\repo\\docs\\需求说明.md",
    "",
    "文件夹：",
    "- D:\\素材 库\\",
    "",
    "用户消息：",
    "请总结这些材料。",
  ].join("\n"),
  "puts labeled attachment paths before the user message",
);
assertTrue(
  composed.indexOf("需要查看内容时先读取这些路径") < composed.indexOf("C:\\repo\\docs\\需求说明.md"),
  "puts the path-reading instruction before attachment paths",
);
const reorderedIds = mergePromptAttachments([file], [folder]).map((attachment) => attachment.id).join("\n");
assertEqual(reorderedIds, `${file.id}\n${folder.id}`, "preserves attachment order when merging");

console.log("prompt attachment state tests passed");
