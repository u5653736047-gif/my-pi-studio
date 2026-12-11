import {
  detectCodeLanguage,
  highlightCodeLines,
  maxHighlightedLineLength,
  maxHighlightedTextLength,
  toolArgumentCode,
  type CodeToken,
} from "./code-highlight";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function lineText(tokens: readonly CodeToken[]): string {
  return tokens.map((token) => token.text).join("");
}

function scopes(tokens: readonly CodeToken[]): string {
  return tokens.map((token) => `${token.scope}:${token.text}`).join("|");
}

function covers(text: string, language: string): boolean {
  const lines = highlightCodeLines(text, language);
  const expected = text.split(/\r?\n/);
  if (lines.length !== expected.length) return false;
  return lines.every((line, index) => lineText(line) === expected[index]);
}

function allPlain(lines: readonly CodeToken[][]): boolean {
  return lines.every((line) => line.every((token) => token.scope === ""));
}

// Every character of the input survives the highlighting.
const samples: ReadonlyArray<readonly [string, string]> = [
  ["const a = 1;", "typescript"],
  ["let x = \"y\";", "typescript"],
  ["echo hello", "bash"],
  ["Get-ChildItem", "powershell"],
  ["{\n  \"a\": 1\n}", "json"],
  ["# comment\nvalue = 1", "python"],
  ["SELECT * FROM t;", "sql"],
  ["", "typescript"],
  ["one\ntwo\nthree", "plaintext"],
  ["line one\r\nline two", "typescript"],
];
for (const [text, language] of samples) {
  assertEqual(covers(text, language), true, `keeps every character of ${language} input`);
}

// A keyword, a number and the plain text between them keep their own scope.
assertEqual(
  scopes(highlightCodeLines("const a = 1;", "typescript")[0] ?? []),
  "keyword:const|: a = |number:1|:;",
  "marks a keyword, a number and the plain text between them",
);

// Html metacharacters come back as the original characters, not entities.
const markup = "const html = \"<div class='x'>&</div>\";";
assertEqual(covers(markup, "typescript"), true, "keeps every character of a line with html metacharacters");
const markupLine = highlightCodeLines(markup, "typescript")[0] ?? [];
assertEqual(lineText(markupLine), markup, "keeps html metacharacters as the original characters");
assertEqual(
  markupLine.some((token) => token.scope === "string" && token.text.includes("<div class='x'>&</div>")),
  true,
  "colors a string that contains html metacharacters",
);

// A string that spans lines keeps its color on every line.
const template = "const a = `first\nsecond`;\nconst b = 1;";
assertEqual(covers(template, "typescript"), true, "keeps every character of a multi line string");
const templateLines = highlightCodeLines(template, "typescript");
assertEqual(
  (templateLines[0] ?? []).some((token) => token.scope === "string"),
  true,
  "colors the first line of a multi line string",
);
assertEqual(
  (templateLines[1] ?? []).some((token) => token.scope === "string"),
  true,
  "colors the second line of a multi line string",
);

// A block comment that spans lines keeps its color on every line.
const blockComment = "/* first\nsecond */\nconst c = 1;";
assertEqual(covers(blockComment, "typescript"), true, "keeps every character of a block comment");
const blockLines = highlightCodeLines(blockComment, "typescript");
assertEqual(
  (blockLines[0] ?? []).some((token) => token.scope === "comment"),
  true,
  "colors the first line of a block comment",
);
assertEqual(
  (blockLines[1] ?? []).some((token) => token.scope === "comment"),
  true,
  "colors the second line of a block comment",
);
assertEqual(
  (blockLines[2] ?? []).some((token) => token.scope === "comment"),
  false,
  "stops coloring after the block comment ends",
);

// An unknown language and plaintext stay plain.
assertEqual(allPlain(highlightCodeLines("const a = 1;", "not-a-language")), true, "renders an unknown language as plain text");
assertEqual(allPlain(highlightCodeLines("const a = 1;", "plaintext")), true, "renders plaintext as plain text");

// Language detection.
const detection: ReadonlyArray<readonly [string, string]> = [
  ["main.ts", "typescript"],
  ["main.tsx", "typescript"],
  ["app.js", "javascript"],
  ["app.jsx", "javascript"],
  ["app.mjs", "javascript"],
  ["app.cjs", "javascript"],
  ["script.py", "python"],
  ["main.go", "go"],
  ["main.rs", "rust"],
  ["Main.java", "java"],
  ["a.c", "c"],
  ["a.h", "c"],
  ["a.cpp", "cpp"],
  ["a.cc", "cpp"],
  ["a.cxx", "cpp"],
  ["a.hpp", "cpp"],
  ["a.cs", "csharp"],
  ["index.html", "xml"],
  ["index.htm", "xml"],
  ["style.css", "css"],
  ["style.scss", "scss"],
  ["data.json", "json"],
  ["ci.yml", "yaml"],
  ["ci.yaml", "yaml"],
  ["pyproject.toml", "toml"],
  ["setup.cfg", "ini"],
  ["app.ini", "ini"],
  ["README.md", "markdown"],
  ["query.sql", "sql"],
  ["run.sh", "bash"],
  ["run.bash", "bash"],
  ["run.zsh", "bash"],
  ["run.ps1", "powershell"],
  ["run.psm1", "powershell"],
  ["run.bat", "dos"],
  ["run.cmd", "dos"],
  ["pom.xml", "xml"],
  ["icon.svg", "xml"],
  ["main.rb", "ruby"],
  ["index.php", "php"],
  ["main.swift", "swift"],
  ["Main.kt", "kotlin"],
  ["init.lua", "lua"],
  ["change.diff", "diff"],
  ["change.patch", "diff"],
  ["Dockerfile", "dockerfile"],
  ["Makefile", "makefile"],
  ["style.less", "less"],
  ["schema.graphql", "graphql"],
  ["schema.gql", "graphql"],
  ["message.proto", "protobuf"],
  ["site.nginx", "nginx"],
  ["nginx.conf", "nginx"],
  ["httpd.conf", "apache"],
  [".htaccess", "apache"],
  ["CMakeLists.txt", "cmake"],
  ["build.gradle", "groovy"],
  ["Main.groovy", "groovy"],
  ["Main.scala", "scala"],
  ["helper.sc", "scala"],
  ["script.pl", "perl"],
  ["script.pm", "perl"],
  ["analysis.r", "r"],
  ["analysis.jl", "julia"],
  ["main.dart", "dart"],
  ["mix.ex", "elixir"],
  ["mix.exs", "elixir"],
  ["app.erl", "erlang"],
  ["Main.hs", "haskell"],
  ["core.clj", "clojure"],
  ["core.cljs", "clojure"],
  ["main.ml", "ocaml"],
  ["main.mli", "ocaml"],
  ["Program.fs", "fsharp"],
  ["Program.fsx", "fsharp"],
  ["Module.vb", "vbnet"],
  ["plot.m", "matlab"],
  ["paper.tex", "latex"],
  ["init.vim", "vim"],
  ["default.nix", "nix"],
  ["View.mm", "objectivec"],
  ["boot.asm", "x86asm"],
  ["app.properties", "properties"],
  ["App.vue", "xml"],
  ["App.svelte", "xml"],
  ["tsconfig.jsonc", "json"],
  ["data.json5", "json"],
  ["notes.txt", "plaintext"],
  ["archive.unknownext", "plaintext"],
  ["", "plaintext"],
  ["C:\\src\\main.ts", "typescript"],
  ["src/lib/app.tsx", "typescript"],
];
for (const [path, expected] of detection) {
  assertEqual(detectCodeLanguage(path), expected, `detects the language of ${path}`);
}

// Every detected language is registered, so a toml file is colored too.
assertEqual(
  (highlightCodeLines("title = 1", "toml")[0] ?? []).some((token) => token.scope !== ""),
  true,
  "colors a toml file",
);

// Every new grammar colors a sample of its own language.
const grammarSamples: ReadonlyArray<readonly [string, string]> = [
  ["@color: red;\n.a { color: @color; }", "less"],
  ["query GetUser { user { id } }", "graphql"],
  ['syntax = "proto3";\nmessage User { string name = 1; }', "protobuf"],
  ["server {\n  listen 80;\n}", "nginx"],
  ["<VirtualHost *:80>\n  DocumentRoot /www\n</VirtualHost>", "apache"],
  ["project(app)\nadd_executable(app main.cpp)", "cmake"],
  ['def name = "x"\nprintln name', "groovy"],
  ['object Main { def main(args: Array[String]): Unit = { println("hi") } }', "scala"],
  ['my $x = 1;\nprint "$x\\n";', "perl"],
  ["x <- c(1, 2, 3)\nmean(x)", "r"],
  ["function f(x)\n    return x + 1\nend", "julia"],
  ['void main() { print("hi"); }', "dart"],
  ["defmodule M do\n  def f(x), do: x + 1\nend", "elixir"],
  ["-module(m).\nf() -> ok.", "erlang"],
  ['main :: IO ()\nmain = putStrLn "hi"', "haskell"],
  ["(defn add [a b] (+ a b))", "clojure"],
  ["let add a b = a + b", "ocaml"],
  ["let add a b = a + b", "fsharp"],
  ['Public Sub Main()\n  Console.WriteLine("hi")\nEnd Sub', "vbnet"],
  ["x = [1 2 3];\ndisp(x)", "matlab"],
  ["\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}", "latex"],
  ["set number\nsyntax on", "vim"],
  ["{ pkgs ? import <nixpkgs> {} }: pkgs.hello", "nix"],
  ["#import <Foundation/Foundation.h>\n@interface A : NSObject\n@end", "objectivec"],
  ["mov eax, 1\nret", "x86asm"],
  ["key=value\nother=thing", "properties"],
];
for (const [text, language] of grammarSamples) {
  assertEqual(covers(text, language), true, `keeps every character of ${language} input`);
  assertEqual(
    (highlightCodeLines(text, language)[0] ?? []).some((token) => token.scope !== ""),
    true,
    `colors a ${language} file`,
  );
}

// Shell tools show their command in the shell language.
const bashSections = toolArgumentCode("bash", JSON.stringify({ command: "ls -la\npwd", timeout: 5000 }, null, 2));
assertEqual(bashSections.length, 2, "splits a bash command from the other arguments");
assertEqual(bashSections[0]?.language, "bash", "highlights a bash command as bash");
assertEqual(bashSections[0]?.text, "ls -la\npwd", "keeps the bash command as it was written");
assertEqual(bashSections[1]?.language, "json", "keeps the other arguments as json");
assertEqual(bashSections[1]?.text, JSON.stringify({ timeout: 5000 }, null, 2), "drops the command key from the other arguments");

const powershellSections = toolArgumentCode("powershell", JSON.stringify({ command: "Get-ChildItem" }, null, 2));
assertEqual(powershellSections.length, 1, "keeps a powershell command in one section");
assertEqual(powershellSections[0]?.language, "powershell", "highlights a powershell command as powershell");
assertEqual(powershellSections[0]?.text, "Get-ChildItem", "keeps the powershell command as it was written");

assertEqual(toolArgumentCode("sh", JSON.stringify({ command: "ls" }))[0]?.language, "bash", "maps sh to bash");
assertEqual(toolArgumentCode("cmd", JSON.stringify({ command: "dir" }))[0]?.language, "dos", "maps cmd to dos");

// Shell arguments without a command stay json.
const bashWithoutCommand = toolArgumentCode("bash", JSON.stringify({ timeout: 5000 }, null, 2));
assertEqual(bashWithoutCommand.length, 1, "keeps shell arguments without a command in one section");
assertEqual(bashWithoutCommand[0]?.language, "json", "keeps shell arguments without a command as json");

// Arguments that are still streaming in are not json yet and stay plain.
const streaming = toolArgumentCode("bash", "{\n  \"comm");
assertEqual(streaming.length, 1, "falls back to one section for arguments that are still streaming");
assertEqual(streaming[0]?.language, "plaintext", "falls back to plain text for arguments that are still streaming");
assertEqual(streaming[0]?.text, "{\n  \"comm", "keeps the raw arguments that are still streaming");

// Other tools keep their arguments as json.
const readSections = toolArgumentCode("read", JSON.stringify({ path: "a.ts" }, null, 2));
assertEqual(readSections.length, 1, "keeps the arguments of a non shell tool in one section");
assertEqual(readSections[0]?.language, "json", "highlights the arguments of a non shell tool as json");
assertEqual(readSections[0]?.text, JSON.stringify({ path: "a.ts" }, null, 2), "keeps the arguments of a non shell tool");

// A line that is too long stays plain, the lines around it keep their color.
const longLine = "x".repeat(maxHighlightedLineLength + 1);
const longLineTokens = highlightCodeLines(longLine, "typescript");
assertEqual(longLineTokens.length, 1, "keeps one line for a line that is too long");
assertEqual(lineText(longLineTokens[0] ?? []), longLine, "keeps every character of a line that is too long");
assertEqual(allPlain(longLineTokens), true, "renders a line that is too long as plain text");

const mixed = `const a = 1;\n${longLine}\nconst b = 2;`;
const mixedTokens = highlightCodeLines(mixed, "typescript");
assertEqual(allPlain([mixedTokens[1] ?? []]), true, "renders only the line that is too long as plain text");
assertEqual(
  (mixedTokens[0] ?? []).some((token) => token.scope === "keyword"),
  true,
  "still colors the lines around a line that is too long",
);

// Text that is too long stays plain.
const longText = "const a = 1;\n".repeat(Math.ceil(maxHighlightedTextLength / 13) + 1);
assertEqual(longText.length > maxHighlightedTextLength, true, "builds text that is over the highlight limit");
const longTextTokens = highlightCodeLines(longText, "typescript");
assertEqual(allPlain(longTextTokens), true, "renders text that is over the highlight limit as plain text");
assertEqual(longTextTokens.map(lineText).join("\n"), longText, "keeps every character of text that is over the highlight limit");

console.log("code highlight tests passed");
