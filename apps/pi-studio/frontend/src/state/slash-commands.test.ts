import {
  completeSlashCommand,
  filterSlashCommands,
  findSlashCommandQuery,
  piSlashCommands,
  type SlashCommand,
} from "./slash-commands";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function command(name: string): SlashCommand {
  const found = piSlashCommands.find((item) => item.name === name);
  if (!found) throw new Error(`missing test command: ${name}`);
  return found;
}

assertEqual(piSlashCommands.length, 24, "mirrors 24 Pi builtin commands");
assertEqual(piSlashCommands.some((item) => item.name === "compact"), true, "includes compact command");
assertEqual(piSlashCommands.some((item) => item.name === "model"), true, "includes model command");
assertEqual(
  piSlashCommands.map((item) => item.name).join(","),
  "settings,model,tree,thinking,scoped-models,export,import,share,bug,copy,name,session,changelog,hotkeys,fork,clone,trust,login,logout,new,compact,resume,reload,quit",
  "keeps Pi builtin command order",
);
assertEqual(
  piSlashCommands.filter((item) => item.argumentHint).map((item) => item.name).join(","),
  "model,thinking,bug,login",
  "keeps argument hints only for model, thinking, bug, and login",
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
assertEqual(insideToken?.end, 5, "extends replacement to the whole token");

const emptyMatches = filterSlashCommands(piSlashCommands, "");
assertEqual(emptyMatches.length, piSlashCommands.length, "keeps all commands for empty query");
assertEqual(emptyMatches[0]?.name, "settings", "keeps Pi order for empty query");
assertEqual(emptyMatches === piSlashCommands, false, "returns a new array for empty query");

const customCommands: SlashCommand[] = [
  { name: "alpha", description: "first" },
  { name: "beta", description: "second" },
];
filterSlashCommands(customCommands, "a");
assertEqual(
  customCommands.map((item) => item.name).join(","),
  "alpha,beta",
  "does not mutate the input commands",
);

assertEqual(filterSlashCommands(piSlashCommands, "mod")[0]?.name, "model", "ranks contiguous prefix match first");
assertEqual(filterSlashCommands(piSlashCommands, "sml")[0]?.name, "scoped-models", "matches ordered query characters");
assertEqual(filterSlashCommands(piSlashCommands, "qp").length, 0, "returns no matches for unknown query");

const completion = completeSlashCommand("/mod", findSlashCommandQuery("/mod", 4)!, command("model"));
assertEqual(completion.text, "/model ", "replaces partial command");
assertEqual(completion.cursor, 7, "places cursor after inserted space");

const indentedCompletion = completeSlashCommand(
  "  /mod\nnext",
  findSlashCommandQuery("  /mod\nnext", 6)!,
  command("model"),
);
assertEqual(indentedCompletion.text, "  /model \nnext", "preserves leading whitespace and following lines");
assertEqual(indentedCompletion.cursor, 9, "tracks cursor with leading whitespace");

const tokenCompletion = completeSlashCommand(
  "/modx value",
  findSlashCommandQuery("/modx value", 4)!,
  command("model"),
);
assertEqual(tokenCompletion.text, "/model  value", "replaces the whole token and preserves following text");
assertEqual(tokenCompletion.cursor, 7, "places cursor before existing separator");

console.log("slash command state tests passed");
