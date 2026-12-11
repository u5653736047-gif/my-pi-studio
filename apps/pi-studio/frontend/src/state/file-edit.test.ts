import {
  detectLineEnding,
  isAgentWorking,
  toDiskText,
  toDocumentText,
  workspaceWriteLocked,
} from "./file-edit";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

assertEqual(isAgentWorking("busy"), true, "a working Agent locks writes");
assertEqual(isAgentWorking("starting"), true, "a starting Agent locks writes");
assertEqual(isAgentWorking("stopping"), true, "a stopping Agent locks writes");
assertEqual(isAgentWorking("running"), false, "an idle session does not lock writes");
assertEqual(isAgentWorking("error"), false, "a failed session does not lock writes");

const sessions = [
  { projectPath: "D:\\repo", state: "running" },
  { projectPath: "D:\\other", state: "busy" },
];
assertEqual(workspaceWriteLocked(sessions, "D:\\repo"), false, "another workspace does not lock this one");
assertEqual(
  workspaceWriteLocked([...sessions, { projectPath: "d:/repo/", state: "busy" }], "D:\\repo"),
  true,
  "a working session of the same workspace locks writes",
);
assertEqual(workspaceWriteLocked([], "D:\\repo"), false, "no session means no lock");
assertEqual(workspaceWriteLocked(sessions, ""), false, "no workspace means no lock");

assertEqual(detectLineEnding("a\r\nb"), "crlf", "detects CRLF");
assertEqual(detectLineEnding("a\nb"), "lf", "detects LF");
assertEqual(detectLineEnding("abc"), "lf", "a file without a line break counts as LF");
assertEqual(toDocumentText("a\r\nb\r\n"), "a\nb\n", "the editor sees LF");
assertEqual(toDiskText("a\nb\n", "crlf"), "a\r\nb\r\n", "a CRLF file keeps CRLF");
assertEqual(toDiskText("a\nb\n", "lf"), "a\nb\n", "an LF file keeps LF");
