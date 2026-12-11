export type CodeTokenKind = "plain" | "keyword" | "string" | "number" | "comment";

export type CodeToken = {
  text: string;
  kind: CodeTokenKind;
};

const keywords = new Set([
  "abstract", "and", "any", "as", "async", "await", "begin", "bool", "boolean", "break", "byte", "case", "catch",
  "char", "class", "const", "constexpr", "continue", "def", "default", "defer", "delete", "do", "double", "elif",
  "else", "end", "enum", "err", "except", "export", "extends", "extern", "false", "final", "finally", "float",
  "fn", "for", "from", "func", "function", "global", "go", "goto", "if", "impl", "implements", "import", "in",
  "include", "inline", "instanceof", "int", "interface", "internal", "is", "lambda", "let", "lock", "long", "match",
  "mod", "module", "mut", "namespace", "native", "new", "nil", "none", "not", "null", "nullptr", "of", "or", "override",
  "package", "pass", "private", "protected", "pub", "public", "raise", "readonly", "ref", "return", "select", "self",
  "set", "short", "sizeof", "static", "struct", "super", "switch", "synchronized", "template", "then", "this", "throw",
  "throws", "trait", "true", "try", "type", "typedef", "typeof", "uint", "ulong", "undefined", "union", "unsafe",
  "unsigned", "use", "using", "var", "virtual", "void", "volatile", "where", "while", "with", "yield",
]);

const identifierStart = /[A-Za-z_$]/;
const identifierPart = /[A-Za-z0-9_$]/;
const digit = /[0-9]/;

/** Splits one source line into highlight tokens. It is line based, so block
 * comments that span lines are colored from their opening to the end of the
 * line, and a line that continues a block comment is not detected. */
export function tokenizeCodeLine(line: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  let plainStart = 0;
  let index = 0;

  const flush = (end: number): void => {
    if (end <= plainStart) return;
    tokens.push({ text: line.slice(plainStart, end), kind: "plain" });
  };
  const push = (end: number, kind: CodeTokenKind): void => {
    flush(index);
    tokens.push({ text: line.slice(index, end), kind });
    index = end;
    plainStart = end;
  };

  while (index < line.length) {
    const char = line[index] ?? "";
    const next = line[index + 1] ?? "";
    const previous = line[index - 1] ?? "";

    if (char === '"' || char === "`" || (char === "'" && !identifierPart.test(previous))) {
      let end = index + 1;
      while (end < line.length) {
        if (line[end] === "\\") {
          end += 2;
          continue;
        }
        if (line[end] === char) break;
        end += 1;
      }
      if (end >= line.length) {
        index += 1;
        continue;
      }
      push(end + 1, "string");
      continue;
    }

    const lineComment = (char === "/" && next === "/") || (char === "#" && (next === "" || next === " " || next === "!"))
      || (char === "-" && next === "-" && (previous === "" || previous === " " || previous === "\t"));
    if (lineComment) {
      flush(index);
      tokens.push({ text: line.slice(index), kind: "comment" });
      return tokens;
    }

    if (char === "/" && next === "*") {
      const close = line.indexOf("*/", index + 2);
      push(close >= 0 ? close + 2 : line.length, "comment");
      continue;
    }

    if (digit.test(char) && !identifierPart.test(previous)) {
      let end = index + 1;
      while (end < line.length && /[0-9._xXa-fA-F]/.test(line[end] ?? "")) end += 1;
      push(end, "number");
      continue;
    }

    if (identifierStart.test(char)) {
      let end = index + 1;
      while (end < line.length && identifierPart.test(line[end] ?? "")) end += 1;
      const word = line.slice(index, end);
      if (keywords.has(word)) {
        push(end, "keyword");
        continue;
      }
      index = end;
      continue;
    }

    index += 1;
  }

  flush(line.length);
  return tokens;
}
