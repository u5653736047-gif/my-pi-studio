import { ancestorFolderPaths, buildFileTree, flattenFiles, searchFiles } from "./file-tree";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

const tree = buildFileTree(["b.ts", "a/c.ts", "a/b.ts", "a/d/e.ts", "/leading/slash.ts", ""]);
assertEqual(tree.length, 3, "creates root nodes");
assertEqual(tree[0]?.name, "a", "sorts folders before files");
assertEqual(tree[0]?.type, "folder", "creates a folder node");
assertEqual(tree[1]?.name, "leading", "sorts folders by name and normalizes leading slashes");
assertEqual(tree[1]?.type, "folder", "creates the second folder node");
assertEqual(tree[2]?.name, "b.ts", "sorts files after folders");
assertEqual(tree[0]?.children.map((node) => node.name).join(","), "d,b.ts,c.ts", "sorts folders before files inside a folder");
assertEqual(tree[0]?.children[0]?.path, "a/d", "uses relative folder paths");
assertEqual(tree[0]?.children[0]?.children[0]?.path, "a/d/e.ts", "uses relative file paths");

const flat = flattenFiles(tree);
assertEqual(flat.length, 5, "flattens every file");
assertEqual(flat.map((file) => file.path).join(","), "a/d/e.ts,a/b.ts,a/c.ts,leading/slash.ts,b.ts", "keeps tree order when flattening");
assertEqual(flat[0]?.dir, "a/d", "records the folder of a file");

assertEqual(searchFiles(tree, "").length, 0, "returns nothing for an empty query");
assertEqual(searchFiles(tree, "C.TS").map((file) => file.path).join(","), "a/c.ts", "matches case insensitively");
assertEqual(searchFiles(tree, "a/d").map((file) => file.path).join(","), "a/d/e.ts", "matches the folder part");

assertEqual(ancestorFolderPaths("a/d/e.ts").join(","), "a,a/d", "lists ancestor folders outermost first");
assertEqual(ancestorFolderPaths("e.ts").length, 0, "has no ancestor folders for a root file");

assertEqual(buildFileTree([]).length, 0, "handles an empty path list");

console.log("file tree tests passed");
