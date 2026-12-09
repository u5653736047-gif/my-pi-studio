import {
  availableSlashCommands,
  filterSlashCommands,
  findSlashCommandQuery,
  guiSlashCommands,
  removeSlashCommand,
  type SlashCommand,
} from "./slash-commands";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function ids(commands: readonly SlashCommand[]): string {
  return commands.map((command) => command.id).join(",");
}

assertEqual(ids(guiSlashCommands), "file,folder,model,compact,stop,new,settings", "keeps the curated GUI command catalog");
assertEqual(
  guiSlashCommands.map((command) => command.description).join(","),
  "添加文件附件,添加文件夹附件,打开模型选择器,压缩当前上下文,停止当前运行,创建新会话,打开设置",
  "describes GUI actions instead of Pi TUI commands",
);

const tuiOnlyCommands = [
  "tree",
  "scoped-models",
  "export",
  "import",
  "share",
  "bug",
  "copy",
  "name",
  "session",
  "changelog",
  "hotkeys",
  "fork",
  "clone",
  "trust",
  "login",
  "logout",
  "resume",
  "reload",
  "quit",
];
for (const name of tuiOnlyCommands) {
  assertEqual(guiSlashCommands.some((command) => command.id === name), false, `omits TUI-only command ${name}`);
}

assertEqual(
  ids(availableSlashCommands({ hasReadySession: false, hasBusySession: false })),
  "file,folder,model,new,settings",
  "keeps unconditional commands without a session",
);
assertEqual(
  ids(availableSlashCommands({ hasReadySession: true, hasBusySession: false })),
  "file,folder,model,compact,new,settings",
  "offers compact for a ready session",
);
assertEqual(
  ids(availableSlashCommands({ hasReadySession: false, hasBusySession: true })),
  "file,folder,model,stop,new,settings",
  "offers stop for a busy session",
);

const singleSlash = findSlashCommandQuery("/", 1);
assertEqual(singleSlash?.query, "", "opens query for a single slash");
assertEqual(singleSlash?.start, 0, "tracks slash start");
assertEqual(singleSlash?.end, 1, "tracks token end");

const indented = findSlashCommandQuery("  /mod", 6);
assertEqual(indented?.query, "mod", "allows whitespace before slash");
assertEqual(indented?.start, 2, "tracks slash after whitespace");

const secondLine = findSlashCommandQuery("abc\n/", 5);
assertEqual(secondLine?.query, "", "opens query on a later line");
assertEqual(secondLine?.start, 4, "tracks slash on later line");

assertEqual(findSlashCommandQuery("hello /", 7), null, "ignores slash after ordinary text");
assertEqual(findSlashCommandQuery("/model args", 11), null, "closes after command arguments start");
assertEqual(findSlashCommandQuery("/", 0), null, "ignores cursor before slash");

const insideToken = findSlashCommandQuery("/modx value", 4);
assertEqual(insideToken?.query, "mod", "reads query up to cursor inside token");
assertEqual(insideToken?.end, 5, "extends removal to the whole token");

const emptyMatches = filterSlashCommands(guiSlashCommands, "");
assertEqual(ids(emptyMatches), ids(guiSlashCommands), "keeps catalog order for empty query");
assertEqual(emptyMatches === guiSlashCommands, false, "returns a new array for empty query");

const commandsBefore = ids(guiSlashCommands);
filterSlashCommands(guiSlashCommands, "mod");
assertEqual(ids(guiSlashCommands), commandsBefore, "does not mutate the input commands");
assertEqual(ids(filterSlashCommands(guiSlashCommands, "mod")), "model", "filters commands by the slash token");
assertEqual(filterSlashCommands(guiSlashCommands, "f").some((command) => command.id === "file"), true, "matches file by ordered characters");
assertEqual(filterSlashCommands(guiSlashCommands, "tree").length, 0, "does not match omitted TUI commands");
assertEqual(filterSlashCommands(guiSlashCommands, "qp").length, 0, "returns no matches for unknown query");

const simpleRemoval = removeSlashCommand("/mod", findSlashCommandQuery("/mod", 4)!);
assertEqual(simpleRemoval.text, "", "removes a standalone slash token");
assertEqual(simpleRemoval.cursor, 0, "places the cursor at the removal point");

const indentedRemoval = removeSlashCommand("  /mod\nnext", findSlashCommandQuery("  /mod\nnext", 6)!);
assertEqual(indentedRemoval.text, "  \nnext", "preserves leading whitespace and following lines");
assertEqual(indentedRemoval.cursor, 2, "tracks cursor with leading whitespace");

const tokenRemoval = removeSlashCommand("/modx value", findSlashCommandQuery("/modx value", 4)!);
assertEqual(tokenRemoval.text, " value", "removes only the slash token and preserves following text");
assertEqual(tokenRemoval.cursor, 0, "places cursor before preserved text");

const multilineRemoval = removeSlashCommand("abc\n/modx keep", findSlashCommandQuery("abc\n/modx keep", 8)!);
assertEqual(multilineRemoval.text, "abc\n keep", "preserves text outside the slash token");
assertEqual(multilineRemoval.cursor, 4, "tracks cursor on the command line");

console.log("slash command state tests passed");

const skillCommands = availableSlashCommands({
  hasReadySession: true,
  hasBusySession: false,
  skills: [{ name: "demo", description: "Demo skill" }],
});
assertEqual(skillCommands.length, 7, "appends workspace skills");
assertEqual(skillCommands.at(-1)?.id, "skill:demo", "uses the skill name as command id");
assertEqual(skillCommands.at(-1)?.insertText, "/skill:demo ", "inserts a skill invocation instead of executing it");
