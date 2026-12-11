export type FileTreeNode = {
  name: string;
  path: string;
  type: "folder" | "file";
  children: FileTreeNode[];
};

export type FlatFile = {
  name: string;
  path: string;
  dir: string;
};

/** Builds a sorted tree from workspace-relative paths with "/" separators. */
export function buildFileTree(paths: readonly string[]): FileTreeNode[] {
  const roots: FileTreeNode[] = [];
  const folders = new Map<string, FileTreeNode>();
  for (const raw of paths) {
    const path = raw.replace(/^\/+|\/+$/g, "");
    const segments = path.split("/").filter((segment) => segment.length > 0);
    if (segments.length === 0) continue;
    let parent = roots;
    let current = "";
    for (let index = 0; index < segments.length - 1; index += 1) {
      const name = segments[index] ?? "";
      current = current ? `${current}/${name}` : name;
      let folder = folders.get(current);
      if (!folder) {
        folder = { name, path: current, type: "folder", children: [] };
        folders.set(current, folder);
        parent.push(folder);
      }
      parent = folder.children;
    }
    const name = segments[segments.length - 1] ?? "";
    parent.push({ name, path: current ? `${current}/${name}` : name, type: "file", children: [] });
  }
  sortTree(roots);
  return roots;
}

export function flattenFiles(tree: readonly FileTreeNode[]): FlatFile[] {
  const files: FlatFile[] = [];
  for (const node of tree) {
    if (node.type === "folder") {
      files.push(...flattenFiles(node.children));
      continue;
    }
    const separator = node.path.lastIndexOf("/");
    files.push({
      name: node.name,
      path: node.path,
      dir: separator >= 0 ? node.path.slice(0, separator) : "",
    });
  }
  return files;
}

export function searchFiles(tree: readonly FileTreeNode[], query: string): FlatFile[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return flattenFiles(tree).filter((file) => file.path.toLowerCase().includes(needle));
}

/** Folder paths that contain the given file path, outermost first. */
export function ancestorFolderPaths(path: string): string[] {
  const segments = path.split("/").filter((segment) => segment.length > 0);
  const folders: string[] = [];
  let current = "";
  for (let index = 0; index < segments.length - 1; index += 1) {
    const name = segments[index] ?? "";
    current = current ? `${current}/${name}` : name;
    folders.push(current);
  }
  return folders;
}

function sortTree(nodes: FileTreeNode[]): void {
  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
    return compareNames(a.name, b.name);
  });
  for (const node of nodes) {
    if (node.children.length > 0) sortTree(node.children);
  }
}

function compareNames(a: string, b: string): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  if (left < right) return -1;
  if (left > right) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
