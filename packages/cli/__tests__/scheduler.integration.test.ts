import { execFileSync } from "node:child_process";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { StraudeConfig } from "../src/lib/auth.js";

const fault = vi.hoisted(() => ({ renamePath: "", error: new Error("injected rename failure") }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    renameSync: (from: Parameters<typeof fs.renameSync>[0], to: Parameters<typeof fs.renameSync>[1]) => {
      if (to === fault.renamePath) throw fault.error;
      fs.renameSync(from, to);
    },
  };
});

const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform")!;
let home: string;
let crontab: string;
let loaded: string;
let calls: string;

const fakeCron = `#!/bin/sh
printf '%s\\n' "$1" >> "$FAKE_CALLS"
case "$1" in
  -l)
    case "$FAKE_READ_FAILURE" in
      1) echo "permission denied" >&2; exit 1 ;;
      silent) exit 1 ;;
      after-removal)
        if [ ! -f "$FAKE_CRONTAB" ]; then echo "verification refused" >&2; exit 1; fi ;;
    esac
    if [ -f "$FAKE_CRONTAB" ]; then cat "$FAKE_CRONTAB"; exit 0; fi
    if [ "$FAKE_BUSYBOX" = 1 ]; then
      echo "crontab: can't open 'test': No such file or directory" >&2
    else
      echo "no crontab for test" >&2
    fi
    exit 1 ;;
  -r) rm -f "$FAKE_CRONTAB" ;;
  -)
    cat > "$FAKE_CRONTAB.input"
    if grep -q "^0 12 " "$FAKE_CRONTAB.input" && [ "$FAKE_INSTALL_FAILURE" = 1 ]; then
      echo "install refused" >&2
      exit 1
    fi
    if [ "$FAKE_ROLLBACK_FAILURE" = 1 ] && ! grep -q "^0 12 " "$FAKE_CRONTAB.input"; then
      echo "rollback refused" >&2
      exit 1
    fi
    mv "$FAKE_CRONTAB.input" "$FAKE_CRONTAB"
    if [ "$FAKE_REMOVE_FAILURE" = 1 ] && ! grep -q '# straude-auto-push' "$FAKE_CRONTAB"; then
      rm "$FAKE_CRONTAB"
      echo "removal failed after write" >&2
      exit 1
    fi ;;
esac
`;

const fakeLaunchd = `#!/bin/sh
printf '%s\\n' "$1" >> "$FAKE_CALLS"
case "$1" in
  print)
    if [ -f "$FAKE_LOADED" ]; then exit 0; fi
    echo "Could not find service" >&2
    exit 113 ;;
  bootstrap) touch "$FAKE_LOADED" ;;
  bootout)
    if [ "$FAKE_BOOTOUT_FAILURE" = 1 ]; then echo "bootout refused" >&2; exit 1; fi
    rm -f "$FAKE_LOADED" ;;
esac
`;

async function fixture() {
  const scheduler = await import("../src/lib/scheduler.js");
  const { AUTO_PUSH_SCRIPT_FILE: wrapper, LAUNCHD_PLIST_PATH: plist, CONFIG_FILE: configPath } = await import("../src/config.js");
  return { ...scheduler, wrapper, plist, configPath };
}

function autoConfig(): StraudeConfig {
  return {
    token: "test", username: "test", api_url: "http://localhost",
    auto_push: { enabled: true, time: "09:00", scheduler: "cron" },
  };
}

describe.skipIf(process.platform === "win32")("scheduler transactions with POSIX command fixtures", () => {
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'straude-&"\'-'));
    crontab = join(home, "crontab");
    loaded = join(home, "loaded");
    calls = join(home, "calls");
    const bin = join(home, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "crontab"), fakeCron, { mode: 0o755 });
    writeFileSync(join(bin, "launchctl"), fakeLaunchd, { mode: 0o755 });
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
    vi.stubEnv("FAKE_CRONTAB", crontab);
    vi.stubEnv("FAKE_LOADED", loaded);
    vi.stubEnv("FAKE_CALLS", calls);
    vi.stubEnv("FAKE_READ_FAILURE", undefined);
    vi.stubEnv("FAKE_INSTALL_FAILURE", undefined);
    vi.stubEnv("FAKE_ROLLBACK_FAILURE", undefined);
    vi.stubEnv("FAKE_REMOVE_FAILURE", undefined);
    vi.stubEnv("FAKE_BOOTOUT_FAILURE", undefined);
    vi.stubEnv("FAKE_BUSYBOX", undefined);
  });

  afterEach(() => {
    fault.renamePath = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    Object.defineProperty(process, "platform", originalPlatform);
    vi.resetModules();
    rmSync(home, { recursive: true, force: true });
  });

  test("auto logs returns complete nonempty lines across read boundaries", async () => {
    const { readLog } = await import("../src/lib/auto-push-logger.js");
    const { AUTO_PUSH_LOG_FILE } = await import("../src/config.js");
    expect(readLog()).toEqual([]);
    mkdirSync(dirname(AUTO_PUSH_LOG_FILE), { recursive: true });
    const lines = Array.from({ length: 60 }, (_, i) => `Synced day ${i} ✓`);
    writeFileSync(AUTO_PUSH_LOG_FILE, "x".repeat(300_000) + "\n" + lines.join("\n\n"));
    expect(readLog()).toEqual(lines.slice(-50));

    const longLine = "✓".repeat(2000);
    writeFileSync(AUTO_PUSH_LOG_FILE, `first\n${longLine}\n\nlast\n`);
    expect(readLog(2)).toEqual([longLine, "last"]);
    writeFileSync(AUTO_PUSH_LOG_FILE, "x".repeat(300_000) + "\nlast");
    expect(readLog()).toEqual(["last"]);
  });

  test("pauses the spinner until login fails on a missing token", async () => {
    const { loginCommand } = await import("../src/commands/login.js");
    const { Spinner } = await import("../src/lib/spinner.js");
    const { loadConfig } = await import("../src/lib/auth.js");
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async (url: string) => Response.json(url.endsWith("/init")
      ? { code: "test", poll_secret: "test", verify_url: "http://localhost" }
      : { status: "completed" }));
    const tty = Object.getOwnPropertyDescriptor(process.stderr, "isTTY");
    Object.defineProperty(process.stderr, "isTTY", { value: true, configurable: true });
    const output = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const spinner = new Spinner("sync");
    try {
      spinner.start();
      const login = loginCommand("http://localhost", { openBrowser: false }).catch(error => error);
      expect(output).toHaveBeenLastCalledWith(expect.stringContaining("\x1B[?25h"));
      output.mockClear();
      await vi.advanceTimersByTimeAsync(1900);
      expect(output).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(100);
      expect((await login).message).toContain("without an authentication token");
      expect(loadConfig()).toBeNull();
      expect(output).toHaveBeenCalledWith(expect.stringContaining("Syncing to Straude"));
    } finally {
      spinner.stop();
      output.mockRestore();
      if (tty) Object.defineProperty(process.stderr, "isTTY", tty);
      else Reflect.deleteProperty(process.stderr, "isTTY");
    }
  });

  test("renaming preserves automation and an account switch removes it transactionally", async ({ onTestFinished }) => {
    const { configPath, wrapper } = await fixture();
    const { loginCommand } = await import("../src/commands/login.js");
    const { enableAutoPush } = await import("../src/commands/auto.js");
    const { loadConfig } = await import("../src/lib/auth.js");
    const { syncAccountKey } = await import("../src/lib/sync-account.js");
    Object.defineProperty(process, "platform", { value: "linux" });
    const token = (sub: string) => `x.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.x`;
    const config = { ...autoConfig(), token: token("first"), last_push_date: "2026-07-01", username: "" };
    enableAutoPush(config);
    expect(readFileSync(wrapper, "utf8")).toContain("--sync-account " + syncAccountKey(config));
    vi.useFakeTimers();
    const login = async (sub: string, username: string, url = config.api_url) => {
      vi.stubGlobal("fetch", async (url: string) => Response.json(url.endsWith("/init")
        ? { code: "test", poll_secret: "test", verify_url: config.api_url }
        : { status: "completed", token: token(sub) + "renewed", username }));
      const result = loginCommand(url, { openBrowser: false });
      const settled = result.catch(error => error);
      await vi.advanceTimersByTimeAsync(2100);
      return settled;
    };
    const log = vi.spyOn(console, "log");
    onTestFinished(() => { log.mockRestore(); });
    expect(await login("first", "renamed")).toBeUndefined();
    expect(log).toHaveBeenCalledWith("Logged in as @renamed");
    expect(loadConfig()?.last_push_date).toBe(config.last_push_date);
    expect(await login("first", "", config.api_url + "/")).toBeUndefined();
    expect(log).toHaveBeenCalledWith("Logged in successfully");
    expect(loadConfig()?.auto_push?.enabled).toBe(true);
    fault.renamePath = configPath;
    expect(await login("second", "")).toBe(fault.error);
    expect(existsSync(wrapper)).toBe(true);
    expect(loadConfig()?.auto_push?.enabled).toBe(true);
    fault.renamePath = "";
    expect(await login("second", "")).toBeUndefined();
    expect(loadConfig()?.last_push_date).toBeUndefined();
    expect(loadConfig()?.auto_push).toBeUndefined();
    expect(existsSync(wrapper)).toBe(false);
    expect(existsSync(crontab)).toBe(false);
  });

  test("enrolls with a mixed-case workspace ID and no cron executable", async () => {
    const { configPath } = await fixture();
    const { workspaceConnect } = await import("../src/commands/workspace.js");
    const { loadWorkspaceSource } = await import("../src/lib/workspace-source.js");
    const config = autoConfig();
    delete config.auto_push;
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, JSON.stringify(config));
    Object.defineProperty(process, "platform", { value: "linux" });
    vi.stubEnv("PATH", home);
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
      expect(url).toContain(id);
      return Response.json({ source: {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", workspace_id: id,
        installation_id: JSON.parse(String(options.body)).installation_id, start_date: "2026-07-01",
      } });
    });
    await workspaceConnect(id.toUpperCase(), true);
    expect(loadWorkspaceSource()?.workspace_id).toBe(id);
    const marker = { ...loadWorkspaceSource(), workspace_id: id.toUpperCase(), source_id: undefined, start_date: undefined };
    writeFileSync(join(dirname(configPath), "workspace.json"), JSON.stringify(marker));
    await workspaceConnect(id, true);
    expect(loadWorkspaceSource()?.start_date).toBe("2026-07-01");
  });

  test("a genuine crontab read failure leaves the wrapper untouched", async () => {
    const { installScheduler, wrapper } = await fixture();
    vi.stubEnv("FAKE_READ_FAILURE", "1");
    expect(() => installScheduler("09:00", "cron")).toThrow("crontab -l failed: permission denied");
    expect(existsSync(wrapper)).toBe(false);
    expect(readFileSync(calls, "utf8")).toBe("-l\n");
  });

  test("a silent crontab read failure leaves the existing table and wrapper untouched", async () => {
    const { installScheduler, wrapper } = await fixture();
    writeFileSync(crontab, "# prior crontab\n");
    vi.stubEnv("FAKE_READ_FAILURE", "silent");

    expect(() => installScheduler("09:00", "cron")).toThrow("crontab -l failed");
    expect(readFileSync(calls, "utf8")).toBe("-l\n");
    expect(readFileSync(crontab, "utf8")).toBe("# prior crontab\n");
    expect(existsSync(wrapper)).toBe(false);
  });

  test("installs cron when BusyBox reports a missing spool file", async () => {
    const { installScheduler, isSchedulerInstalled, wrapper } = await fixture();
    vi.stubEnv("FAKE_BUSYBOX", "1");

    installScheduler("09:00", "cron");
    expect(isSchedulerInstalled("cron")).toBe(true);
    expect(existsSync(wrapper)).toBe(true);
  });

  test.each(["rename", "install", "rollback"])("preserves the cron snapshot on %s failure", async (failure) => {
    const { installScheduler, wrapper } = await fixture();
    const existing = "# user job\n7 9 * * * echo hello\n";
    writeFileSync(crontab, existing);
    mkdirSync(dirname(wrapper), { recursive: true });
    writeFileSync(wrapper, Buffer.from([0, 255, 42]));
    chmodSync(wrapper, 0o710);
    if (failure === "rename") fault.renamePath = wrapper;
    else vi.stubEnv("FAKE_INSTALL_FAILURE", "1");
    if (failure === "rollback") vi.stubEnv("FAKE_ROLLBACK_FAILURE", "1");

    expect(() => installScheduler("12:00", "cron")).toThrow(
      failure === "rename" ? fault.error : "crontab - failed: install refused",
    );
    expect(readFileSync(calls, "utf8")).toBe(failure === "rename" ? "-l\n" : "-l\n-\n-\n");
    expect(readFileSync(crontab, "utf8")).toBe(existing);
    expect(readFileSync(wrapper)).toEqual(Buffer.from([0, 255, 42]));
    expect(statSync(wrapper).mode & 0o777).toBe(0o710);
    expect(readdirSync(dirname(wrapper))).toEqual(["auto-push.sh"]);
  });

  test.each(["absent", "empty"])("rolls back to an %s crontab", async (prior) => {
    const { installScheduler, wrapper } = await fixture();
    if (prior === "empty") writeFileSync(crontab, "");
    vi.stubEnv("FAKE_INSTALL_FAILURE", "1");
    expect(() => installScheduler("12:00", "cron")).toThrow("crontab - failed: install refused");
    expect(readFileSync(calls, "utf8")).toBe(prior === "empty" ? "-l\n-\n-\n" : "-l\n-\n-r\n");
    expect(existsSync(crontab)).toBe(prior === "empty");
    if (prior === "empty") expect(readFileSync(crontab, "utf8")).toBe("");
    expect(existsSync(wrapper)).toBe(false);
  });

  test("skips absent cron only during enrollment without a prior installation", async () => {
    const { uninstallScheduler, wrapper } = await fixture();
    vi.stubEnv("PATH", home);
    expect(() => uninstallScheduler("cron", true)).not.toThrow();
    expect(() => uninstallScheduler("cron")).toThrow("Restore crontab");
    mkdirSync(dirname(wrapper), { recursive: true });
    writeFileSync(wrapper, "prior");
    expect(() => uninstallScheduler("cron", true)).toThrow("Restore crontab");
  });

  test("updates and removes only the generated cron entry", async () => {
    const { installScheduler, uninstallScheduler, isSchedulerInstalled, wrapper } = await fixture();
    const user = "# notes: # straude-auto-push\n0 7 * * * echo hello # straude-auto-push\n";
    writeFileSync(crontab, user);
    expect(isSchedulerInstalled("cron")).toBe(false);
    const legacy = `0 6 * * * ${wrapper} >> ${join(home, ".straude/auto-push.log")} 2>&1 # straude-auto-push\n`;
    writeFileSync(crontab, user + legacy);
    expect(isSchedulerInstalled("cron")).toBe(true);
    installScheduler("09:00", "cron");
    installScheduler("11:00", "cron");
    expect(readFileSync(crontab, "utf8").split("\n").slice(0, 3)).toEqual([
      ...user.trimEnd().split("\n"), expect.stringMatching(/^0 11 /),
    ]);
    expect(statSync(wrapper).mode & 0o777).toBe(0o755);
    vi.stubEnv("FAKE_ROLLBACK_FAILURE", "1");
    expect(() => uninstallScheduler("cron")).toThrow("crontab - failed: rollback refused");
    expect(existsSync(wrapper)).toBe(true);
    vi.stubEnv("FAKE_ROLLBACK_FAILURE", "0");
    uninstallScheduler("cron");
    expect(readFileSync(crontab, "utf8")).toBe(user);
    expect(existsSync(wrapper)).toBe(false);
  });

  test("restores cron when verification fails after removal", async () => {
    const { installScheduler, uninstallScheduler, wrapper } = await fixture();
    installScheduler("09:00", "cron");
    const prior = readFileSync(crontab);
    const original = readFileSync(wrapper);
    vi.stubEnv("FAKE_READ_FAILURE", "after-removal");
    writeFileSync(calls, "");

    expect(() => uninstallScheduler("cron")).toThrow("crontab -l failed: verification refused");
    expect(readFileSync(calls, "utf8")).toBe("-l\n-r\n-l\n-\n");
    expect(readFileSync(crontab)).toEqual(prior);
    expect(readFileSync(wrapper)).toEqual(original);
  });

  test("restores cron when removal writes before failing and verification fails", async () => {
    const { installScheduler, uninstallScheduler, wrapper } = await fixture();
    writeFileSync(crontab, "7 9 * * * echo hello\n");
    installScheduler("09:00", "cron");
    const prior = readFileSync(crontab);
    const original = readFileSync(wrapper);
    vi.stubEnv("FAKE_REMOVE_FAILURE", "1");
    vi.stubEnv("FAKE_READ_FAILURE", "after-removal");
    writeFileSync(calls, "");

    expect(() => uninstallScheduler("cron")).toThrow("crontab - failed: removal failed after write");
    expect(readFileSync(calls, "utf8")).toBe("-l\n-\n-l\n-\n");
    expect(readFileSync(crontab)).toEqual(prior);
    expect(readFileSync(wrapper)).toEqual(original);
  });

  test.each(["install", "uninstall"])("cron %s rollback preserves a concurrent crontab edit", async (operation) => {
    const { installScheduler, uninstallScheduler } = await fixture();
    writeFileSync(crontab, "# prior crontab\n");
    const rollbackInstall = installScheduler("09:00", "cron");
    const rollback = operation === "install" ? rollbackInstall : uninstallScheduler("cron");
    const edited = readFileSync(crontab, "utf8") + "7 9 * * * echo hello\n";
    writeFileSync(crontab, edited);
    rollback();
    expect(readFileSync(crontab, "utf8")).toBe(edited);
  });

  test("keeps a loaded launchd service when its plist is missing", async () => {
    const { installScheduler, plist, wrapper } = await fixture();
    writeFileSync(loaded, "");

    expect(() => installScheduler("10:00", "launchd")).toThrow("service is loaded but its plist is missing");
    expect(readFileSync(calls, "utf8")).toBe("print\n");
    expect(existsSync(loaded)).toBe(true);
    expect(existsSync(plist)).toBe(false);
    expect(existsSync(wrapper)).toBe(false);
  });

  test("escapes plist paths and keeps files until launchd unloads the job", async () => {
    const { installScheduler, uninstallScheduler, isSchedulerInstalled, plist, wrapper } = await fixture();
    installScheduler("10:00", "launchd");
    const xml = readFileSync(plist, "utf8");
    expect(xml).toContain(`<string>${wrapper.replaceAll("&", "&amp;")}</string>`);
    if (process.platform === "darwin") {
      execFileSync("plutil", ["-lint", "--", plist]);
      expect(execFileSync("plutil", ["-extract", "ProgramArguments.1", "raw", "-o", "-", "--", plist], {
        encoding: "utf8",
      }).trimEnd()).toBe(wrapper);
    }
    expect(statSync(plist).mode & 0o777).toBe(0o600);
    vi.stubEnv("FAKE_BOOTOUT_FAILURE", "1");
    expect(() => uninstallScheduler("launchd")).toThrow("bootout refused");
    expect(readFileSync(plist, "utf8")).toBe(xml);
    expect(existsSync(wrapper)).toBe(true);
    vi.stubEnv("FAKE_BOOTOUT_FAILURE", "0");
    uninstallScheduler("launchd");
    expect(isSchedulerInstalled("launchd")).toBe(false);
    expect(existsSync(plist)).toBe(false);
    expect(existsSync(wrapper)).toBe(false);
  });

  test.each([true, false])("restores launchd files and prior loaded state: %s", async (active) => {
    const { installScheduler, isSchedulerInstalled, plist, wrapper } = await fixture();
    installScheduler("09:00", "launchd");
    const priorPlist = readFileSync(plist);
    const original = Buffer.from([0, 255, 42]);
    writeFileSync(wrapper, original);
    chmodSync(wrapper, 0o710);
    chmodSync(plist, 0o640);
    if (!active) rmSync(loaded);

    const rollback = installScheduler("12:00", "launchd");
    expect(isSchedulerInstalled("launchd")).toBe(true);
    rollback();

    expect(isSchedulerInstalled("launchd")).toBe(active);
    expect(readFileSync(plist)).toEqual(priorPlist);
    expect(statSync(plist).mode & 0o777).toBe(0o640);
    expect(readFileSync(wrapper)).toEqual(original);
    expect(statSync(wrapper).mode & 0o777).toBe(0o710);
  });

  test("keeps the prior job after the inner cron install rolls back", async () => {
    const { installScheduler, wrapper } = await fixture();
    const { enableAutoPush } = await import("../src/commands/auto.js");
    Object.defineProperty(process, "platform", { value: "linux" });
    installScheduler("09:00", "cron");
    const prior = readFileSync(crontab);
    const original = readFileSync(wrapper);
    vi.stubEnv("FAKE_INSTALL_FAILURE", "1");
    writeFileSync(calls, "");
    expect(() => enableAutoPush(autoConfig(), "12:00")).toThrow("crontab - failed: install refused");
    expect(readFileSync(calls, "utf8")).toBe("-l\n-\n-\n");
    expect(readFileSync(crontab)).toEqual(prior);
    expect(readFileSync(wrapper)).toEqual(original);
  });

  test.each([false, true])("preserves the config error when schedule restoration fails: %s", async (failRestore) => {
    const { installScheduler, configPath, isSchedulerInstalled } = await fixture();
    const { enableAutoPush } = await import("../src/commands/auto.js");
    Object.defineProperty(process, "platform", { value: "linux" });
    const config = autoConfig();
    installScheduler("09:00", "cron");
    const prior = readFileSync(crontab);
    fault.renamePath = configPath;
    if (failRestore) vi.stubEnv("FAKE_ROLLBACK_FAILURE", "1");
    expect(() => enableAutoPush(config, "12:00")).toThrow(fault.error);
    expect(config.auto_push?.time).toBe("09:00");
    expect(isSchedulerInstalled("cron")).toBe(true);
    if (failRestore) expect(readFileSync(crontab, "utf8")).toMatch(/^0 12 /);
    else expect(readFileSync(crontab)).toEqual(prior);
  });

  test.each([true, false])("restores the exact cron installation on config failure, with prior config: %s", async (configured) => {
    const { installScheduler, configPath, wrapper } = await fixture();
    const { enableAutoPush } = await import("../src/commands/auto.js");
    Object.defineProperty(process, "platform", { value: "linux" });
    const config = autoConfig();
    if (!configured) delete config.auto_push;
    installScheduler("09:00", "cron");
    const prior = readFileSync(crontab);
    const original = Buffer.from([0, 255, 42]);
    writeFileSync(wrapper, original);
    chmodSync(wrapper, 0o710);
    fault.renamePath = configPath;

    expect(() => enableAutoPush(config, "12:00")).toThrow(fault.error);
    expect(readFileSync(crontab)).toEqual(prior);
    expect(readFileSync(wrapper)).toEqual(original);
    expect(statSync(wrapper).mode & 0o777).toBe(0o710);
  });

  test("restores both installations when config fails during a switch from hooks to cron", async () => {
    const { installScheduler, configPath, wrapper } = await fixture();
    const { CLAUDE_SETTINGS_PATH } = await import("../src/lib/hooks.js");
    const { enableAutoPush } = await import("../src/commands/auto.js");
    Object.defineProperty(process, "platform", { value: "linux" });
    const config = autoConfig();
    config.auto_push!.mechanism = "hooks";
    mkdirSync(dirname(CLAUDE_SETTINGS_PATH), { recursive: true });
    const settings = Buffer.from('  {"hooks":{"SessionEnd":[{"matcher":"clear","hooks":[{"type":"command","command":"straude push","shell":"bash"}]}]}}\r\n');
    writeFileSync(CLAUDE_SETTINGS_PATH, settings);
    chmodSync(CLAUDE_SETTINGS_PATH, 0o640);
    installScheduler("09:00", "cron");
    const prior = readFileSync(crontab);
    const original = readFileSync(wrapper);
    fault.renamePath = configPath;

    expect(() => enableAutoPush(config, "12:00")).toThrow(fault.error);
    expect(config.auto_push?.mechanism).toBe("hooks");
    expect(readFileSync(CLAUDE_SETTINGS_PATH)).toEqual(settings);
    expect(statSync(CLAUDE_SETTINGS_PATH).mode & 0o777).toBe(0o640);
    expect(readFileSync(crontab)).toEqual(prior);
    expect(readFileSync(wrapper)).toEqual(original);
  });
});
