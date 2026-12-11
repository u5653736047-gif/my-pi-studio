export type DiffLineKind = "context" | "add" | "remove" | "hunk";

export type DiffLine = {
  kind: DiffLineKind;
  /** Line number of the new file, or of the old file for removed lines. */
  number: string;
  marker: string;
  text: string;
};

const hunkPattern = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

const headerPrefixes = [
  "diff --git ",
  "index ",
  "--- ",
  "+++ ",
  "new file mode",
  "deleted file mode",
  "old mode",
  "new mode",
  "similarity index",
  "rename from ",
  "rename to ",
  "copy from ",
  "copy to ",
  "Binary files ",
  "GIT binary patch",
];

/** Parses unified diff text into display lines. File headers are skipped. */
export function parseUnifiedDiff(diff: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let oldNumber = 0;
  let newNumber = 0;
  let inHunk = false;
  for (const raw of diff.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const hunk = hunkPattern.exec(line);
    if (hunk) {
      oldNumber = Number(hunk[1]);
      newNumber = Number(hunk[2]);
      inHunk = true;
      lines.push({ kind: "hunk", number: "", marker: "", text: line });
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith("+")) {
      lines.push({ kind: "add", number: String(newNumber), marker: "+", text: line.slice(1) });
      newNumber += 1;
      continue;
    }
    if (line.startsWith("-")) {
      lines.push({ kind: "remove", number: String(oldNumber), marker: "-", text: line.slice(1) });
      oldNumber += 1;
      continue;
    }
    if (line.startsWith("\\")) {
      lines.push({ kind: "context", number: "", marker: "\\", text: line.slice(1).trim() });
      continue;
    }
    if (line.startsWith(" ")) {
      lines.push({ kind: "context", number: String(newNumber), marker: " ", text: line.slice(1) });
      oldNumber += 1;
      newNumber += 1;
      continue;
    }
    if (line === "") continue;
    lines.push({ kind: "context", number: "", marker: "", text: line });
  }
  return lines;
}
