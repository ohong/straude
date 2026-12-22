import {
  fchmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { durableBackgroundInvocation, exactBackgroundCommand } from "./background-command.js";

export const CLAUDE_SETTINGS_PATH = join(homedir(), ".claude", "settings.json");

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function groupHooks(group: unknown): unknown[] {
  return isObject(group) && Array.isArray(group.hooks) ? group.hooks : [];
}

function powerShellBackgroundCommand(): string {
  const durable = durableBackgroundInvocation();
  if (!durable) return exactBackgroundCommand();
  return "& " + [durable.executable, ...durable.args, "push", "--non-interactive"]
    .map((value) => "'" + value.replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&") + "'")
    .join(" ");
}

function isOwnedHook(hook: unknown): hook is Record<string, unknown> {
  if (!isObject(hook) || hook.type !== "command" || typeof hook.command !== "string") return false;
  const command = hook.command.replace(/ --sync-account [a-f0-9]{64}$/, "");
  if (command === "straude push" || command === exactBackgroundCommand()) return true;
  if (/^(?:npx --yes|bunx) straude@\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)? push --non-interactive$/.test(command)) {
    return true;
  }

  const powerShell = command.startsWith("& ");
  if (powerShell && command === powerShellBackgroundCommand()) return true;
  const pathToken = powerShell
    ? String.raw`('(?:[^'\r\n]|'')*')`
    : String.raw`('(?:[^'\r\n]|'\\'')*'|"[^"$\`\r\n]+"|[^\s'"$&;|<>()\`]+)`;
  const prefix = powerShell ? "& " : "";
  const match = command.match(new RegExp(`^${prefix}${pathToken}(?: ${pathToken})? (?:push --non-interactive|'push' '--non-interactive')$`));
  if (!match) return false;
  const paths = match.slice(1).filter((token): token is string => token !== undefined)
    .map((token) => (token.startsWith("'") || token.startsWith('"')
      ? token.slice(1, -1).replaceAll(powerShell ? "''" : "'\\''", "'")
      : token).replaceAll("\\", "/"));
  const [executable, script] = paths;
  if (!executable) return false;
  if (!/^(?:\/|[A-Za-z]:\/)/.test(executable)) return false;
  const name = basename(executable);
  if (!script) return /^straude(?:\.exe|\.cmd)?$/i.test(name);
  return /^(?:node|bun)(?:\.exe)?$/i.test(name)
    && /^(?:\/|[A-Za-z]:\/)/.test(script)
    && /\/straude\/(?:packages\/cli\/)?dist\/index\.js$/i.test(script);
}

function readSettings(): {
  raw: Buffer;
  mode: number;
  settings: Record<string, unknown>;
  hooks: Record<string, unknown> | undefined;
  sessionEnd: unknown[];
} {
  if (!existsSync(CLAUDE_SETTINGS_PATH)) {
    throw new Error(
      "Claude Code settings not found. Is Claude Code installed?\n" +
        `Expected: ${CLAUDE_SETTINGS_PATH}`,
    );
  }
  const raw = readFileSync(CLAUDE_SETTINGS_PATH);
  const mode = statSync(CLAUDE_SETTINGS_PATH).mode & 0o7777;
  let settings: unknown;
  try {
    settings = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    throw new Error(`Invalid JSON in ${CLAUDE_SETTINGS_PATH}: ${String(error)}`, { cause: error });
  }
  if (!isObject(settings)) throw new Error(`Expected an object in ${CLAUDE_SETTINGS_PATH}.`);
  const { hooks } = settings;
  if (hooks !== undefined && !isObject(hooks)) {
    throw new Error(`Expected hooks to be an object in ${CLAUDE_SETTINGS_PATH}.`);
  }
  const sessionEnd = hooks?.SessionEnd;
  if (sessionEnd !== undefined && !Array.isArray(sessionEnd)) {
    throw new Error(`Expected hooks.SessionEnd to be an array in ${CLAUDE_SETTINGS_PATH}.`);
  }
  return { raw, mode, settings, hooks, sessionEnd: sessionEnd ?? [] };
}

function writeSettings(content: string | Buffer, mode: number): void {
  const temporary = `${CLAUDE_SETTINGS_PATH}.${process.pid}.${randomUUID()}.tmp`;
  let fd: number | undefined;
  try {
    fd = openSync(temporary, "wx", mode);
    writeFileSync(fd, content);
    fchmodSync(fd, mode);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, CLAUDE_SETTINGS_PATH);
    try {
      const directory = openSync(dirname(CLAUDE_SETTINGS_PATH), "r");
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    } catch {
      // Windows and some filesystems do not support fsync on directories.
    }
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Preserve the original write failure.
      }
    }
    try {
      unlinkSync(temporary);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        // A cleanup failure must not hide a successful atomic rename.
      }
    }
  }
}

function writeSettingsWithRollback(writtenContent: string, raw: Buffer, mode: number): () => void {
  const writtenBytes = Buffer.from(writtenContent);
  writeSettings(writtenBytes, 0o600);
  return () => {
    try {
      if (readFileSync(CLAUDE_SETTINGS_PATH).equals(writtenBytes)) writeSettings(raw, mode);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  };
}

export function installClaudeCodeHook(accountKey?: string): () => void {
  const { raw, mode, settings, hooks, sessionEnd } = readSettings();
  const binding = accountKey ? ` --sync-account ${accountKey}` : "";
  const canonical = { type: "command", command: exactBackgroundCommand() + binding, timeout: 300, async: true };
  const seenMatchers = new Set<string>();
  let changed = false;
  const groups = sessionEnd.flatMap((group): unknown[] => {
    const entries = groupHooks(group);
    if (!isObject(group) || !entries.some(isOwnedHook)) return [group];
    const matcher = typeof group.matcher === "string" ? group.matcher : "";
    const retained = entries.flatMap((entry): unknown[] => {
      if (!isOwnedHook(entry)) return [entry];
      if (seenMatchers.has(matcher)) {
        changed = true;
        return [];
      }
      seenMatchers.add(matcher);
      const command = entry.shell === "powershell" || entry.shell === "pwsh"
        ? powerShellBackgroundCommand() + binding
        : canonical.command;
      if (entry.command === command && entry.timeout === 300 && entry.async === true) {
        return [entry];
      }
      changed = true;
      return [{ ...entry, ...canonical, command }];
    });
    return retained.length ? [{ ...group, hooks: retained }] : [];
  });
  if (seenMatchers.size && !changed) return () => {};
  if (!seenMatchers.size) groups.push({ hooks: [canonical] });
  const writtenContent = JSON.stringify({ ...settings, hooks: { ...hooks, SessionEnd: groups } }, null, 2) + "\n";
  return writeSettingsWithRollback(writtenContent, raw, mode);
}

export function uninstallClaudeCodeHook(): () => void {
  if (!existsSync(CLAUDE_SETTINGS_PATH)) return () => {};
  const { raw, mode, settings, hooks, sessionEnd } = readSettings();
  if (!hooks || !sessionEnd.some((group) => groupHooks(group).some(isOwnedHook))) return () => {};
  const groups = sessionEnd.flatMap((group): unknown[] => {
    const entries = groupHooks(group);
    if (!isObject(group) || !entries.some(isOwnedHook)) return [group];
    const retained = entries.filter((entry) => !isOwnedHook(entry));
    return retained.length ? [{ ...group, hooks: retained }] : [];
  });
  if (groups.length) hooks.SessionEnd = groups;
  else delete hooks.SessionEnd;
  const writtenContent = JSON.stringify(settings, null, 2) + "\n";
  return writeSettingsWithRollback(writtenContent, raw, mode);
}

export function isClaudeCodeHookInstalled(): boolean {
  if (!existsSync(CLAUDE_SETTINGS_PATH)) return false;
  try {
    return readSettings().sessionEnd.some((group) => groupHooks(group).some(isOwnedHook));
  } catch {
    return false;
  }
}
