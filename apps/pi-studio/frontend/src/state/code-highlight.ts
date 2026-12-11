import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import apache from "highlight.js/lib/languages/apache";
import clojure from "highlight.js/lib/languages/clojure";
import cmake from "highlight.js/lib/languages/cmake";
import dart from "highlight.js/lib/languages/dart";
import elixir from "highlight.js/lib/languages/elixir";
import erlang from "highlight.js/lib/languages/erlang";
import fsharp from "highlight.js/lib/languages/fsharp";
import graphql from "highlight.js/lib/languages/graphql";
import groovy from "highlight.js/lib/languages/groovy";
import haskell from "highlight.js/lib/languages/haskell";
import julia from "highlight.js/lib/languages/julia";
import latex from "highlight.js/lib/languages/latex";
import less from "highlight.js/lib/languages/less";
import matlab from "highlight.js/lib/languages/matlab";
import nginx from "highlight.js/lib/languages/nginx";
import nix from "highlight.js/lib/languages/nix";
import objectivec from "highlight.js/lib/languages/objectivec";
import ocaml from "highlight.js/lib/languages/ocaml";
import perl from "highlight.js/lib/languages/perl";
import properties from "highlight.js/lib/languages/properties";
import protobuf from "highlight.js/lib/languages/protobuf";
import r from "highlight.js/lib/languages/r";
import scala from "highlight.js/lib/languages/scala";
import vim from "highlight.js/lib/languages/vim";
import vbnet from "highlight.js/lib/languages/vbnet";
import x86asm from "highlight.js/lib/languages/x86asm";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import dos from "highlight.js/lib/languages/dos";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

/** One colored piece of a line. Scope is a highlight.js scope name without the
 * "hljs-" prefix, and "" for plain text. */
export type CodeToken = {
  text: string;
  scope: string;
};

/** A registered highlight.js language name, or "plaintext". */
export type CodeLanguage = string;

/** Text longer than this is rendered without highlighting. */
export const maxHighlightedTextLength = 200_000;

/** A single line longer than this is rendered without highlighting. */
export const maxHighlightedLineLength = 4_000;

const LANGUAGES: ReadonlyArray<readonly [string, Parameters<typeof hljs.registerLanguage>[1]]> = [
  ["bash", bash],
  ["powershell", powershell],
  ["dos", dos],
  ["json", json],
  ["yaml", yaml],
  // highlight.js ships no TOML grammar. The INI grammar covers the same
  // "key = value" shape and both comment styles, so TOML files use it.
  ["toml", ini],
  ["ini", ini],
  ["markdown", markdown],
  ["javascript", javascript],
  ["typescript", typescript],
  ["python", python],
  ["go", go],
  ["rust", rust],
  ["java", java],
  ["c", c],
  ["cpp", cpp],
  ["csharp", csharp],
  ["css", css],
  ["scss", scss],
  ["xml", xml],
  ["sql", sql],
  ["diff", diff],
  ["dockerfile", dockerfile],
  ["makefile", makefile],
  ["ruby", ruby],
  ["php", php],
  ["swift", swift],
  ["kotlin", kotlin],
  ["lua", lua],
  ["less", less],
  ["graphql", graphql],
  ["protobuf", protobuf],
  ["nginx", nginx],
  ["apache", apache],
  ["cmake", cmake],
  ["groovy", groovy],
  ["scala", scala],
  ["perl", perl],
  ["r", r],
  ["julia", julia],
  ["dart", dart],
  ["elixir", elixir],
  ["erlang", erlang],
  ["haskell", haskell],
  ["clojure", clojure],
  ["ocaml", ocaml],
  ["fsharp", fsharp],
  ["vbnet", vbnet],
  ["matlab", matlab],
  ["latex", latex],
  ["vim", vim],
  ["nix", nix],
  ["objectivec", objectivec],
  ["x86asm", x86asm],
  ["properties", properties],
];

for (const [name, definition] of LANGUAGES) {
  hljs.registerLanguage(name, definition);
}

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, CodeLanguage>> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  go: "go",
  rs: "rust",
  java: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  cs: "csharp",
  html: "xml",
  htm: "xml",
  css: "css",
  scss: "scss",
  json: "json",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  md: "markdown",
  sql: "sql",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  ps1: "powershell",
  psm1: "powershell",
  bat: "dos",
  cmd: "dos",
  xml: "xml",
  svg: "xml",
  rb: "ruby",
  php: "php",
  swift: "swift",
  kt: "kotlin",
  lua: "lua",
  diff: "diff",
  patch: "diff",
  less: "less",
  graphql: "graphql",
  gql: "graphql",
  proto: "protobuf",
  nginx: "nginx",
  groovy: "groovy",
  gradle: "groovy",
  scala: "scala",
  sc: "scala",
  pl: "perl",
  pm: "perl",
  r: "r",
  jl: "julia",
  dart: "dart",
  ex: "elixir",
  exs: "elixir",
  erl: "erlang",
  hs: "haskell",
  clj: "clojure",
  cljs: "clojure",
  ml: "ocaml",
  mli: "ocaml",
  fs: "fsharp",
  fsx: "fsharp",
  vb: "vbnet",
  m: "matlab",
  matlab: "matlab",
  tex: "latex",
  vim: "vim",
  nix: "nix",
  mm: "objectivec",
  asm: "x86asm",
  properties: "properties",
  vue: "xml",
  svelte: "xml",
  jsonc: "json",
  json5: "json",
};

const LANGUAGE_BY_FILE_NAME: Readonly<Record<string, CodeLanguage>> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  "nginx.conf": "nginx",
  "httpd.conf": "apache",
  "cmakelists.txt": "cmake",
  ".htaccess": "apache",
};

const SHELL_LANGUAGE_BY_TOOL: Readonly<Record<string, CodeLanguage>> = {
  bash: "bash",
  sh: "bash",
  shell: "bash",
  powershell: "powershell",
  pwsh: "powershell",
  cmd: "dos",
};

const COMMAND_KEYS = ["command", "cmd", "script"] as const;

const HTML_ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#x27;": "'",
};

/** A block of text that should be highlighted with one language. */
export type ToolCodeSection = {
  language: CodeLanguage;
  text: string;
};

/** Maps a file path to the language used to highlight its content. */
export function detectCodeLanguage(path: string): CodeLanguage {
  const name = baseName(path);
  if (!name) return "plaintext";
  const lower = name.toLowerCase();
  const byFileName = LANGUAGE_BY_FILE_NAME[lower];
  if (byFileName) return byFileName;
  const dot = lower.lastIndexOf(".");
  if (dot <= 0) return "plaintext";
  return LANGUAGE_BY_EXTENSION[lower.slice(dot + 1)] ?? "plaintext";
}

/** Highlights text and returns one token list per line. The tokens of a line
 * always join back to that line, so nothing is dropped or reordered. */
export function highlightCodeLines(text: string, language: CodeLanguage): CodeToken[][] {
  const lines = text.split(/\r?\n/);
  if (language === "plaintext" || !hljs.getLanguage(language)) return plainLines(lines);
  if (text.length > maxHighlightedTextLength) return plainLines(lines);

  let html: string;
  try {
    html = hljs.highlight(lines.join("\n"), { language, ignoreIllegals: true }).value;
  } catch {
    return plainLines(lines);
  }

  const tokens = toLineTokens(htmlToFlatTokens(html), lines.length);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.length > maxHighlightedLineLength) {
      tokens[index] = plainLines([line])[0] ?? [];
    }
    const joined = (tokens[index] ?? []).map((token) => token.text).join("");
    if (joined !== line) return plainLines(lines);
  }
  return tokens;
}

/** Splits tool arguments into the blocks that should be highlighted. Shell
 * tools show their command in the shell language, everything else stays JSON.
 * Arguments that are still streaming in are not valid JSON yet and stay plain. */
export function toolArgumentCode(toolName: string, argumentsText: string): ToolCodeSection[] {
  const shellLanguage = SHELL_LANGUAGE_BY_TOOL[toolName.trim().toLowerCase()];
  const parsed = parseJson(argumentsText);

  if (shellLanguage && parsed && isJsonObject(parsed)) {
    for (const key of COMMAND_KEYS) {
      const command = parsed[key];
      if (typeof command !== "string") continue;
      const sections: ToolCodeSection[] = [{ language: shellLanguage, text: command }];
      const remaining: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(parsed)) {
        if (name === key) continue;
        remaining[name] = value;
      }
      if (Object.keys(remaining).length > 0) {
        sections.push({ language: "json", text: JSON.stringify(remaining, null, 2) });
      }
      return sections;
    }
  }

  if (parsed) return [{ language: "json", text: argumentsText }];
  return [{ language: "plaintext", text: argumentsText }];
}

function plainLines(lines: readonly string[]): CodeToken[][] {
  return lines.map((line) => (line ? [{ text: line, scope: "" }] : []));
}

function baseName(path: string): string {
  const trimmed = path.trim();
  const parts = trimmed.split(/[\\/]/);
  return parts.at(-1) ?? trimmed;
}

function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function htmlToFlatTokens(html: string): Array<{ text: string; scope: string }> {
  const tokens: Array<{ text: string; scope: string }> = [];
  const scopes: string[] = [];
  let index = 0;
  let textStart = 0;

  const flushText = (end: number): void => {
    if (end <= textStart) return;
    const scope = scopes.at(-1) ?? "";
    const text = unescapeHtml(html.slice(textStart, end));
    if (!text) return;
    const last = tokens.at(-1);
    if (last && last.scope === scope) {
      last.text += text;
      return;
    }
    tokens.push({ text, scope });
  };

  while (index < html.length) {
    const next = html.indexOf("<", index);
    if (next < 0) break;
    flushText(next);
    if (html.startsWith("<span", next)) {
      const close = html.indexOf(">", next);
      if (close < 0) break;
      const className = /class="([^"]*)"/.exec(html.slice(next, close))?.[1] ?? "";
      scopes.push(scopeFromClassName(className));
      index = close + 1;
      textStart = index;
      continue;
    }
    if (html.startsWith("</span>", next)) {
      scopes.pop();
      index = next + 7;
      textStart = index;
      continue;
    }
    const close = html.indexOf(">", next);
    if (close < 0) break;
    index = close + 1;
    textStart = index;
  }

  flushText(html.length);
  return tokens;
}

function scopeFromClassName(className: string): string {
  for (const candidate of className.split(/\s+/)) {
    if (!candidate.startsWith("hljs-")) continue;
    return candidate.slice("hljs-".length).replace(/[^a-z0-9_-]/g, "");
  }
  return "";
}

function unescapeHtml(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|#x27);/g, (match) => HTML_ENTITIES[match] ?? match);
}

function toLineTokens(
  flat: ReadonlyArray<{ text: string; scope: string }>,
  lineCount: number,
): CodeToken[][] {
  const lines: CodeToken[][] = Array.from({ length: lineCount }, () => []);
  let lineIndex = 0;
  for (const token of flat) {
    const parts = token.text.split("\n");
    for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
      if (partIndex > 0) {
        lineIndex += 1;
        if (lineIndex >= lineCount) break;
      }
      const part = parts[partIndex] ?? "";
      if (!part) continue;
      const bucket = lines[lineIndex];
      if (!bucket) continue;
      const last = bucket.at(-1);
      if (last && last.scope === token.scope) {
        last.text += part;
        continue;
      }
      bucket.push({ text: part, scope: token.scope });
    }
  }
  return lines;
}
