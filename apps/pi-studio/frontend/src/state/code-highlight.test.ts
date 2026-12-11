import { tokenizeCodeLine } from "./code-highlight";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function kinds(line: string): string {
  return tokenizeCodeLine(line)
    .map((token) => `${token.kind}:${token.text}`)
    .join("|");
}

function covers(line: string): boolean {
  return tokenizeCodeLine(line)
    .map((token) => token.text)
    .join("") === line;
}

assertEqual(
  kinds('const a = "x"; // note'),
  'keyword:const|plain: a = |string:"x"|plain:; |comment:// note',
  "splits keywords, strings and line comments",
);
assertEqual(
  kinds("let x = 42;"),
  "keyword:let|plain: x = |number:42|plain:;",
  "marks numbers",
);
assertEqual(
  kinds("/* doc */ return;"),
  "comment:/* doc */|plain: |keyword:return|plain:;",
  "marks block comments",
);
assertEqual(
  kinds("value = 0x1F;"),
  "plain:value = |number:0x1F|plain:;",
  "marks hexadecimal numbers",
);
assertEqual(
  kinds("const t = `a ${b} c`;"),
  "keyword:const|plain: t = |string:`a ${b} c`|plain:;",
  "marks template strings",
);
assertEqual(kinds("#include <stdio.h>"), "plain:#|keyword:include|plain: <stdio.h>", "does not treat a preprocessor line as a comment");
assertEqual(kinds("x = a // b"), "plain:x = a |comment:// b", "marks a slash comment after code");
assertEqual(kinds("// only"), "comment:// only", "marks a comment line");
assertEqual(kinds(""), "", "handles an empty line");
assertEqual(kinds("name = don't;"), "plain:name = don't;", "does not start a string inside a word");
assertEqual(kinds('const a = "open'), 'keyword:const|plain: a = "open', "leaves an unterminated string plain");

for (const line of ["const a = 'x';", 'const a = "x\\"y";', "if (a && b) { return 1; }", "x = arr[0];", "path/to/file.ts", "  indented = true"]) {
  assertEqual(covers(line), true, `keeps every character of ${line}`);
}

console.log("code highlight tests passed");
