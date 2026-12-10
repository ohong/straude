import {
  fchmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { exactBackgroundCommand } from "./background-command.js";

export const CLAUDE_SETTINGS_PATH = join(homedir(), ".claude", "settings.json");

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function groupHooks(group: unknown): unknown[] {
  return isObject(group) && Array.isArray(group.hooks) ? group.hooks : [];
}

function isStraudePath(path: string): boolean {
  return /^(?:\/|[A-Za-z]:\/)/.test(path)
    && /\/(?:straude(?:\.exe)?|(?:straude|packages\/cli)\/dist\/index\.js)$/.test(path);
}

function isOwnedHook(hook: unknown): hook is Record<string, unknown> {
  if (!isObject(hook) || hook.type !== "command" || typeof hook.command !== "string") return false;
  const { command } = hook;
  if (command === "straude push" || command === exactBackgroundCommand()) return true;
  if (/^(?:npx --yes|bunx) straude@\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)? push --non-interactive$/.test(command)) {
    return true;
  }

  // Accept shellQuote's single-quote escapes and simple quoted or bare paths.
  const pathToken = String.raw`('(?:[^'\r\n]|'\\'')*'|"[^"$\`\\\r\n]+"|[^\s'"$&;|<>()\`]+)`;
  const match = command.match(new RegExp(`^${pathToken}(?: ${pathToken})? (?:push --non-interactive|'push' '--non-interactive')$`));
  if (!match) return false;
  const paths = match.slice(1).filter((token): token is string => token !== undefined)
    .map((token) => (token.startsWith("'") || token.startsWith('"')
      ? token.slice(1, -1).replaceAll("'\\''", "'")
      : token).replaceAll("\\", "/"));
  const [executable, script] = paths;
  if (!executable) return false;
  if (!script) return isStraudePath(executable);
  return /^(?:\/|[A-Za-z]:\/)/.test(executable)
    && /^(?:node|bun)(?:\.exe)?$/.test(basename(executable))
    && isStraudePath(script);
}

function readSettings(): {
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
  const raw = readFileSync(CLAUDE_SETTINGS_PATH, "utf-8");
  let settings: unknown;
  try {
    settings = JSON.parse(raw);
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
  return { settings, hooks, sessionEnd: sessionEnd ?? [] };
}

function writeSettings(settings: Record<string, unknown>): void {
  const temporary = `${CLAUDE_SETTINGS_PATH}.${process.pid}.${randomUUID()}.tmp`;
  let fd: number | undefined;
  try {
    fd = openSync(temporary, "wx", 0o600);
    writeFileSync(fd, JSON.stringify(settings, null, 2) + "\n", "utf-8");
    fchmodSync(fd, 0o600);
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

export function installClaudeCodeHook(): void {
  const { settings, hooks, sessionEnd } = readSettings();
  const canonical = { type: "command", command: exactBackgroundCommand(), timeout: 300, async: true };
  let found = false;
  let changed = false;
  const groups = sessionEnd.flatMap((group): unknown[] => {
    const entries = groupHooks(group);
    if (!isObject(group) || !entries.some(isOwnedHook)) return [group];
    const retained = entries.flatMap((entry): unknown[] => {
      if (!isOwnedHook(entry)) return [entry];
      if (found) {
        changed = true;
        return [];
      }
      found = true;
      if (entry.command === canonical.command && entry.timeout === 300 && entry.async === true
        && Object.keys(entry).length === Object.keys(canonical).length) {
        return [entry];
      }
      changed = true;
      return [canonical];
    });
    return retained.length ? [{ ...group, hooks: retained }] : [];
  });
  if (found && !changed) return;
  if (!found) groups.push({ hooks: [canonical] });
  writeSettings({ ...settings, hooks: { ...hooks, SessionEnd: groups } });
}

export function uninstallClaudeCodeHook(): void {
  if (!existsSync(CLAUDE_SETTINGS_PATH)) return;
  const { settings, hooks, sessionEnd } = readSettings();
  if (!hooks || !sessionEnd.some((group) => groupHooks(group).some(isOwnedHook))) return;
  const groups = sessionEnd.flatMap((group): unknown[] => {
    const entries = groupHooks(group);
    if (!isObject(group) || !entries.some(isOwnedHook)) return [group];
    const retained = entries.filter((entry) => !isOwnedHook(entry));
    return retained.length ? [{ ...group, hooks: retained }] : [];
  });
  if (groups.length) hooks.SessionEnd = groups;
  else delete hooks.SessionEnd;
  writeSettings(settings);
}

export function isClaudeCodeHookInstalled(): boolean {
  if (!existsSync(CLAUDE_SETTINGS_PATH)) return false;
  try {
    return readSettings().sessionEnd.some((group) => groupHooks(group).some(isOwnedHook));
  } catch {
    return false;
  }
}
