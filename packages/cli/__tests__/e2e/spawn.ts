import { spawn, type SpawnOptions } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_DIST_ENTRY = resolve(__dirname, "../../dist/index.js");

export interface SpawnResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
}

export interface SpawnCliOptions {
  args: string[];
  home?: string;
  env?: NodeJS.ProcessEnv;
  truncateStdout?: boolean;
  timeoutMs?: number;
}

export function spawnCli(opts: SpawnCliOptions): Promise<SpawnResult> {
  const home = opts.home ?? mkdtempSync(join(tmpdir(), "straude-e2e-"));
  mkdirSync(home, { recursive: true });

  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    STRAUDE_TELEMETRY_DISABLED: "1",
    NODE_ENV: "test",
    ...opts.env,
    HOME: home,
    USERPROFILE: home,
  };

  return new Promise((resolveResult, reject) => {
    const spawnOpts: SpawnOptions = {
      env,
      stdio: opts.truncateStdout ? ["ignore", "pipe", "pipe"] : "pipe",
    };
    const child = spawn(process.execPath, [CLI_DIST_ENTRY, ...opts.args], spawnOpts);

    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
      if (opts.truncateStdout) {
        child.stdout?.destroy();
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });

    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`spawnCli timed out after ${opts.timeoutMs ?? 15_000}ms`));
    }, opts.timeoutMs ?? 15_000);

    child.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
    child.on("close", (exitCode, signal) => {
      clearTimeout(timeout);
      resolveResult({ stdout, stderr, exitCode, signal });
    });
  });
}

export function rmDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
  }
}
