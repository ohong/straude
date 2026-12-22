import { symlinkSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
    installClaudeCodeHook("a".repeat(64));
    installClaudeCodeHook("a".repeat(64));
    const installed = settings().hooks.SessionEnd[0];
    expect(installed.hooks).toHaveLength(2);
    expect(installed.hooks[0]).toEqual(userHook);
    expect(installed.hooks[1].command).toContain("--non-interactive --sync-account " + "a".repeat(64));
    uninstallClaudeCodeHook();
    expect(settings().hooks.SessionEnd).toEqual([{ matcher: "clear", hooks: [userHook] }]);
  },
);

test.skipIf(process.platform === "win32")("resolves installed bin links but refuses package runner caches", async () => {
  const { CLI_VERSION } = await import("../src/config.js");
  const { durableBackgroundInvocation, exactBackgroundCommand } = await import("../src/lib/background-command.js");
  const original = process.argv[1]!;
  const home = mkdtempSync(join(tmpdir(), "straude-bin-"));
  homes.push(home);
  try {
    for (const dir of [home, join(home, "_npx", "temp")]) {
      const dist = join(dir, "node_modules", "straude", "dist");
      mkdirSync(dist, { recursive: true });
      const script = join(dist, "index.js");
      writeFileSync(script, "");
      process.argv[1] = join(dir, "straude");
      symlinkSync(script, process.argv[1]);
      if (dir === home) expect(durableBackgroundInvocation()?.args).toEqual([realpathSync(script)]);
      else {
        expect(durableBackgroundInvocation()).toBeNull();
        expect(exactBackgroundCommand()).toContain(`straude@${CLI_VERSION} push`);
      }
    }
  } finally {
    process.argv[1] = original;
  }
});

async function hookSettings() {
  const home = mkdtempSync(join(tmpdir(), "straude-hooks-"));
  homes.push(home);
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  mkdirSync(join(home, ".claude"));
  return import("../src/lib/hooks.js");
}

test("deduplicates owned hooks per matcher while preserving malformed entries and group metadata", async () => {
  const { installClaudeCodeHook, uninstallClaudeCodeHook, isClaudeCodeHookInstalled, CLAUDE_SETTINGS_PATH } = await hookSettings();
  const { exactBackgroundCommand, shellQuote } = await import("../src/lib/background-command.js");
  const command = (value: string) => ({ type: "command", command: value });
  const canonical = { ...command(exactBackgroundCommand()), async: true, timeout: 300 };
  const user = command("echo straude push completed");
  const malformed = [null, "unexpected", { matcher: "x" }, { hooks: [null, user] }, { hooks: [] }];
  const first = { matcher: "clear", custom: true, hooks: [user, command("straude push")] };
  const durable = ["/opt/tools/node", "/home/O'Brien/straude/packages/cli/dist/index.js", "push", "--non-interactive"]
    .map(shellQuote).join(" ");
  const settings = {
    hooks: {
      SessionEnd: [
        ...malformed,
        first,
        { hooks: [command("straude push"), command(durable)] },
        { matcher: "clear", hooks: [canonical] },
        { matcher: "prompt_input_exit", hooks: [
          command('"/path with spaces/straude" push --non-interactive'),
          command("/usr/bin/straude push --non-interactive"),
          user,
          command("bunx straude@1.2.3-beta.1+build push --non-interactive"),
          command("npx --yes straude@0.2.0 push --non-interactive"),
        ] },
      ],
    },
  };
  const read = () => readFileSync(CLAUDE_SETTINGS_PATH, "utf8");
  writeFileSync(CLAUDE_SETTINGS_PATH, JSON.stringify(settings));
  expect(isClaudeCodeHookInstalled()).toBe(true);
  installClaudeCodeHook();
  const expected = [
    ...malformed,
    { ...first, hooks: [user, canonical] },
    { hooks: [canonical] },
    { matcher: "prompt_input_exit", hooks: [canonical, user] },
  ];
  expect(JSON.parse(read()).hooks.SessionEnd).toEqual(expected);

  const unformatted = JSON.stringify(JSON.parse(read()));
  writeFileSync(CLAUDE_SETTINGS_PATH, unformatted);
  installClaudeCodeHook();
  expect(read()).toBe(unformatted);

  uninstallClaudeCodeHook();
  expect(JSON.parse(read()).hooks.SessionEnd).toEqual([
    ...malformed, { ...first, hooks: [user] }, { matcher: "prompt_input_exit", hooks: [user] },
  ]);
  expect(isClaudeCodeHookInstalled()).toBe(false);
});

test.each(["powershell", "pwsh"])("upgrades a durable %s hook and recognizes it on uninstall", async (shell) => {
  const { installClaudeCodeHook, uninstallClaudeCodeHook, CLAUDE_SETTINGS_PATH } = await hookSettings();
  const directory = join(homes.at(-1)!, "O'Brien", "node_modules", "straude", "dist");
  mkdirSync(directory, { recursive: true });
  const script = join(directory, "index.js");
  writeFileSync(script, "");
  const hook = { type: "command", command: "straude push", shell };
  writeFileSync(CLAUDE_SETTINGS_PATH, JSON.stringify({ hooks: { SessionEnd: [{ hooks: [hook] }] } }));

  const originalScript = process.argv[1];
  try {
    process.argv[1] = script;
    installClaudeCodeHook();
    const installed = JSON.parse(readFileSync(CLAUDE_SETTINGS_PATH, "utf8"));
    const executable = realpathSync(process.execPath).replaceAll("'", "''");
    const scriptPath = realpathSync(script).replaceAll("'", "''");
    expect(installed.hooks.SessionEnd).toEqual([{ hooks: [{
      ...hook, command: `& '${executable}' '${scriptPath}' 'push' '--non-interactive'`, timeout: 300, async: true,
    }] }]);
    const compact = JSON.stringify(installed);
    writeFileSync(CLAUDE_SETTINGS_PATH, compact);
    installClaudeCodeHook();
    expect(readFileSync(CLAUDE_SETTINGS_PATH, "utf8")).toBe(compact);
  } finally {
    process.argv[1] = originalScript;
  }
  uninstallClaudeCodeHook();
  expect(JSON.parse(readFileSync(CLAUDE_SETTINGS_PATH, "utf8")).hooks).toEqual({});
});

test.each(["install", "uninstall"])("hook %s rollback preserves a concurrent settings edit", async (operation) => {
  const { installClaudeCodeHook, uninstallClaudeCodeHook, CLAUDE_SETTINGS_PATH } = await hookSettings();
  writeFileSync(CLAUDE_SETTINGS_PATH, "{}");
  const rollbackInstall = installClaudeCodeHook();
  const rollback = operation === "install" ? rollbackInstall : uninstallClaudeCodeHook();
  const edited = { ...JSON.parse(readFileSync(CLAUDE_SETTINGS_PATH, "utf8")), concurrentSetting: true };
  const bytes = JSON.stringify(edited);
  writeFileSync(CLAUDE_SETTINGS_PATH, bytes);
  rollback();
  expect(readFileSync(CLAUDE_SETTINGS_PATH, "utf8")).toBe(bytes);
});

test("upgrades a Windows Straude hook without changing its shell or an unrelated CLI hook", async () => {
  const { installClaudeCodeHook, uninstallClaudeCodeHook, CLAUDE_SETTINGS_PATH } = await hookSettings();
  const { exactBackgroundCommand } = await import("../src/lib/background-command.js");
  const unrelated = { type: "command", command: "/usr/bin/node /work/other-project/packages/cli/dist/index.js push --non-interactive" };
  const windows = {
    type: "command",
    command: String.raw`"C:\Program Files\nodejs\node.exe" "C:\Users\alice\AppData\Roaming\npm\node_modules\straude\dist\index.js" push --non-interactive`,
    shell: "bash",
  };
  const group = { matcher: "clear", hooks: [unrelated, windows] };
  writeFileSync(CLAUDE_SETTINGS_PATH, JSON.stringify({ hooks: { SessionEnd: [group] } }));
  const groups = () => JSON.parse(readFileSync(CLAUDE_SETTINGS_PATH, "utf8")).hooks.SessionEnd;

  installClaudeCodeHook();
  expect(groups()).toEqual([{
    ...group,
    hooks: [unrelated, { ...windows, command: exactBackgroundCommand(), timeout: 300, async: true }],
  }]);
  uninstallClaudeCodeHook();
  expect(groups()).toEqual([{ ...group, hooks: [unrelated] }]);

  writeFileSync(CLAUDE_SETTINGS_PATH, JSON.stringify({ hooks: { SessionEnd: [group] } }));
  uninstallClaudeCodeHook();
  expect(groups()).toEqual([{ ...group, hooks: [unrelated] }]);
});

test.each([
  "{ broken", "null", "[]", "42", '"text"',
  '{"hooks":null}', '{"hooks":[]}', '{"hooks":"text"}',
  '{"hooks":{"SessionEnd":null}}', '{"hooks":{"SessionEnd":{}}}',
])("rejects invalid Claude settings without rewriting %s", async (raw) => {
  const { installClaudeCodeHook, uninstallClaudeCodeHook, CLAUDE_SETTINGS_PATH } = await hookSettings();
  const bytes = Buffer.from(`  ${raw}\r\n`);
  writeFileSync(CLAUDE_SETTINGS_PATH, bytes);
  for (const operation of [installClaudeCodeHook, uninstallClaudeCodeHook]) {
    expect(operation).toThrow(CLAUDE_SETTINGS_PATH);
    expect(readFileSync(CLAUDE_SETTINGS_PATH)).toEqual(bytes);
  }
});
