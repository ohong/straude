import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

function newestMtimeMs(paths: string[]): number {
  let newest = 0;
  const stack = [...paths];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let stats;
    try {
      stats = statSync(current);
    } catch {
      continue;
    }
    if (stats.isDirectory()) {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        stack.push(join(current, entry.name));
      }
    } else if (stats.mtimeMs > newest) {
      newest = stats.mtimeMs;
    }
  }
  return newest;
}

function outputMtimeMs(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

export default function setup() {
  // Every worker must launch the binary from this checkout, including filtered runs.
  // Skip rebuilding @straude/shared or the CLI bundle when dist outputs are already newer
  // than all inputs (e.g., repeated vitest runs or immediately after turbo ^build).
  const cliDir = fileURLToPath(new URL("../../", import.meta.url));
  const sharedDir = join(cliDir, "..", "shared");
  const sharedDistEntry = join(sharedDir, "dist", "index.js");
  const sharedInputNewest = newestMtimeMs([
    join(sharedDir, "src"),
    join(sharedDir, "package.json"),
    join(sharedDir, "tsconfig.json"),
  ]);

  if (outputMtimeMs(sharedDistEntry) < sharedInputNewest) {
    execFileSync("bun", ["run", "build:shared"], { cwd: cliDir, stdio: "inherit" });
  }

  const cliDistEntry = join(cliDir, "dist", "index.js");
  const cliInputNewest = newestMtimeMs([
    join(cliDir, "src"),
    join(cliDir, "package.json"),
    join(cliDir, "tsup.config.ts"),
    join(sharedDir, "dist"),
  ]);

  if (outputMtimeMs(cliDistEntry) < cliInputNewest) {
    execFileSync("bunx", ["tsup"], { cwd: cliDir, stdio: "inherit" });
  }
}
