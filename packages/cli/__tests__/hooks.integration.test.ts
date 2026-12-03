import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";

const homes: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

test.each(["straude push", "npx --yes straude@0.2.0 push --non-interactive"])(
  "replaces the installed %s hook and leaves user commands alone",
  async legacyCommand => {
    const home = mkdtempSync(join(tmpdir(), "straude-hooks-"));
    homes.push(home);
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    const { installClaudeCodeHook, uninstallClaudeCodeHook, CLAUDE_SETTINGS_PATH } = await import("../src/lib/hooks.js");
    expect(CLAUDE_SETTINGS_PATH).toBe(join(home, ".claude", "settings.json"));
    mkdirSync(join(home, ".claude"));
    const userHook = { type: "command", command: "echo straude push completed" };
    const hookGroup = { matcher: "clear", hooks: [userHook, { type: "command", command: legacyCommand }] };
    writeFileSync(CLAUDE_SETTINGS_PATH, JSON.stringify({ hooks: { SessionEnd: [hookGroup] } }));
    const settings = () => JSON.parse(readFileSync(CLAUDE_SETTINGS_PATH, "utf8"));
    installClaudeCodeHook();
    installClaudeCodeHook();
    const installed = settings().hooks.SessionEnd[0];
    expect(installed.hooks).toHaveLength(2);
    expect(installed.hooks[0]).toEqual(userHook);
    expect(installed.hooks[1].command).toContain("--non-interactive");
    uninstallClaudeCodeHook();
    expect(settings().hooks.SessionEnd).toEqual([{ matcher: "clear", hooks: [userHook] }]);
  },
);
