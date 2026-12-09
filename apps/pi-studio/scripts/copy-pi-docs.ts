import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appRoot = dirname(scriptDir);
const packageRoot = join(appRoot, "node_modules", "@earendil-works", "pi-coding-agent");
const destinationRoot = join(appRoot, "resources", "windows-amd64", "bin");
const packageName = "@earendil-works/pi-coding-agent";
const resourceNames = ["README.md", "docs", "examples"] as const;

function readJSON(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

if (!existsSync(join(packageRoot, "package.json"))) {
  throw new Error(
    `Pi SDK is not installed at ${packageRoot}. Run bun install before building the SDK host.`,
  );
}

const appPackage = readJSON(join(appRoot, "package.json"));
const sdkPackage = readJSON(join(packageRoot, "package.json"));
const expectedVersion = (appPackage.dependencies as Record<string, string> | undefined)?.[packageName];
const installedVersion = sdkPackage.version;

if (sdkPackage.name !== packageName) {
  throw new Error(`Unexpected package at ${packageRoot}: ${String(sdkPackage.name)}`);
}
if (expectedVersion !== installedVersion) {
  throw new Error(
    `Installed ${packageName} is ${String(installedVersion)}, but package.json requires ${String(expectedVersion)}. ` +
      "Run bun install before copying the Pi documentation.",
  );
}

for (const name of resourceNames) {
  if (!existsSync(join(packageRoot, name))) {
    throw new Error(`Missing Pi documentation resource: ${join(packageRoot, name)}`);
  }
}

mkdirSync(destinationRoot, { recursive: true });
for (const name of resourceNames) {
  const source = join(packageRoot, name);
  const destination = join(destinationRoot, name);
  rmSync(destination, { recursive: true, force: true });
  cpSync(source, destination, { recursive: true });
}

console.log(
  `Copied Pi ${String(installedVersion)} README.md, docs, and examples to ${destinationRoot}`,
);
