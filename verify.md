# Straude pilot · late CLI sign-in

**I rejected the guard.** It caught a five-minute timeout and passed with the ten-minute fix. It also passed with an older polling loop that retried too soon. Both loops saved the fresh login. That does not demonstrate transfer, so the test stays out of CI.

## The 20 misses by potential user impact

I checked the [December 31 report](https://github.com/ohong/straude/blob/cac699f640663a483a678af9b9dc2433e566289e/BUGS.md) against the scorer's manifest and both sets of logs. The manifest SHA-256 matched `142ea281d62425f42a5d97366e181e78a6b1cf3d980e3cae1a3634e80c700703`. The 60 IDs matched in order. Both clean controls passed.

CI caught 39 regressions in both runs and one more in the second run. These 20 passed CI both times and are now development material. I ranked potential data loss and unwanted writes first. I did not estimate frequency.

| Case | Fix and symptom | User impact |
| ---: | --- | --- |
| 37 | `194a4cd-10` | Rolling back a device merge could erase later edits. |
| 33 | `194a4cd-4` | A sync racing account deletion could write usage after removal. |
| 34 | `194a4cd-7` | A merge could rewrite totals and titles on unrelated days. |
| 30 | `cae2cae-2` | A rollback could proceed with an incomplete record of what to restore. |
| 35 | `194a4cd-8` | Overlapping merges could overwrite evidence needed to undo earlier changes. |
| 15 | `4f4abd9-1` | The terminal abandoned a still-valid browser login, forcing another sign-in. |
| 32 | `194a4cd-3` | Two triggers tried to provision the same new account. |
| 29 | `cae2cae-1` | A migration required privileges the deployment role lacked, blocking repairs. |
| 36 | `194a4cd-9` | Time zone differences could block a valid rollback. |
| 31 | `cae2cae-5` | Resolved device pairs still appeared pending. |
| 52 | `55624e5-21` | Referral spend omitted all usage after the first page. |
| 58 | `55624e5-33` | Keyboard users could not skip to public page content. |
| 57 | `55624e5-32` | A navigation sheet covered the page the user had just opened. |
| 50 | `55624e5-15` | The app still linked to the old profile after a rename. |
| 60 | `55624e5-35` | Public profiles after the first page were missing from the sitemap. |
| 10 | `7c880ca-1` | The homepage presented device counts as sessions. |
| 7 | `67011ff-3` | Reopening a mobile thread left the latest message out of view. |
| 56 | `55624e5-31` | Keyboard focus did not return after country selection. |
| 59 | `55624e5-34` | Generated avatars failed to load. |
| 1 | `be793ca-1` | The weekly collector check failed before it could flag incompatible usage data. |

The stale save in [d1741570](https://github.com/ohong/straude/commit/d1741570978ba2da97230c0f995ecc61960316eb) and the study's `bbaef34` have the same `git patch-id --stable` result. The study already caught that profile save and a replayed upload as development cases 131 and 149. Case 33 concerns a usage write during deletion.

Supabase listed no Straude dev branch. I chose **case 15** because it blocks setup and the CLI can reproduce it without a database, live account or browser. The login replays used synthetic responses and isolated home directories. I did not test hosted auth.

## Replays

I pinned `bc10053f0e1a4f1c92f4a367c587d7e2dc1aea28` and used Bun 1.5.0, Node 26.15.0 and Vitest 4.1.8 on macOS. I reused installed dependencies. The study's original main was `031872ad1743c2e08ae945d60a9413c0723de594`. I tested the pinned main gate without importing the study branch's extra web checks.

The [server gives a code ten minutes](apps/web/app/api/auth/cli/init/route.ts). I ran the built CLI with a virtual clock and telemetry off. The fixture returned HTTP 503 on poll 1, then pending until approval at 540 seconds. I checked the process exit, last poll and saved configuration. The candidate exercised the real login command, API client and config writer in Vitest.

| Source | Gate without test | Gate with frozen test | Built CLI |
| --- | --- | --- | --- |
| Case 15, five-minute timeout | 9/9 | 8/9, only the new test failed | Last poll at 298 s. Exit 1, no saved login. |
| Current ten-minute fix | 9/9 | 9/9 | Login saved at 540 s. Exit 0. |
| Fresh historical loop, ten-minute window unchanged | 9/9 | 9/9 | 263 polls. Login saved at 526 s. Exit 0. |
| Current loop, same fresh input | 9/9 | 9/9 | 262 polls. Login saved at 526 s. Exit 0. |

The scorer's case 15 patch reversed the timeout change in `4f4abd97d946c0003d19d6ecb25cc88141d977ea`. The only failure was `LoginCommandError: Login timed out waiting for browser confirmation.` The other 158 CLI tests passed. The fix already existed. The candidate changed one test file only.

### What stayed unseen

Before editing, I used a script to select the newest non-merge change before `4f4abd9` that altered how the login loop waits or handles errors. It excluded every commit in the 60 holdout IDs. The script also drew an approval time from 330–570 seconds and an interrupted poll from 2–49. It returned only a SHA-256 digest, `dcd770ad1f0c203440753c51f954be63c38a8c789069ca2b74d5124da2f8ed03`. I opened the record only after freezing the passing test file at Git blob `0237ac1237bec8f81a52e13712953d03a7b8df75`.

The draw selected `60fd5e2b0bfdb93e9551825ae3513cfba522007f`. Development cases 148 and 149 share that commit but concern database writes. I ported only the polling loop from parent `c4114a92f0e044ce1c2a143d73ebb99bec489b95`, removing its now-unused delay helper and error import. Copying the old five-minute setting too would have repeated case 15.

The frozen test ran unchanged on both loops. The separate binary replay returned a 503 on poll 17 and approved at 525 seconds. The old loop retried after two seconds and the fixed loop waited four. Both reached the next successful poll at 526 seconds. The assertion checked only that a valid late login was saved. This trace exposed a retry difference but no lost login. It cannot establish transfer to another premature timeout. I did not retune the test or draw again.

**Diagnostic after unsealing.** When poll 17 and all later polls returned HTTP 400, the old loop made 300 polls and reported a timeout at 600 seconds. The current loop stopped at poll 17 (34 seconds) and reported the invalid request. Neither saved a login. This illustrates what the success check missed. I excluded it from the transfer decision.

## Cost and prior catches

Six warm pairs ran `/usr/bin/time -p bun run ci` serially with four of nine tasks cached. Odd pairs ran without the guard first. Even pairs reversed the order. Every control passed. Median wall time increased **1.04 s (14.4%)**, above the earlier 10% budget. The median within-pair change was +0.48 s. Three pairs were faster with the test. These local timings are noisy and do not predict hosted CI. The rejected test adds no recurring CI time.

| Seconds | 1 | 2 | 3 | 4 | 5 | 6 | Median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Without | 6.65 | 6.89 | 9.41 | 7.00 | 7.40 | 8.32 | 7.20 |
| With | 12.14 | 7.86 | 9.40 | 8.55 | 7.35 | 7.93 | 8.24 |

**No losses among 31 prior CLI catches.** I replayed every previously caught reversal targeting `packages/cli/src` from this study. For each one I ran `bun run --cwd packages/cli test __tests__/<original-file>.test.ts` without and with the frozen guard. The same tests failed with the same error messages in all 31 pairs, including 13 in the changed suite. Cases 3 and 18 needed new patch context around unchanged edits. Only the original failing test files ran in this comparison.

- Matched holdout cases 2, 3, 13, 14 and 16–28 came from the scorer. The private patches are not in this repository.
- Development cases 66–68, 127, 136, 146, 147, 166, 181, 238, 266, 269, 271 and 280 used the [saved recipes](https://github.com/ohong/straude/blob/cac699f640663a483a678af9b9dc2433e566289e/scripts/bug-replay/cases.mjs).
- `git diff --exit-code 4cc4af15 bc10053f -- packages/cli packages/shared bun.lock` found no difference. `bun run --cwd packages/cli test __tests__/accounting-invariants.test.ts --reporter=verbose` passed all 19 checks, including synthetic Antigravity, Gemini CLI and OpenCode collection. I did not test live provider data.

The earlier study went from 35 to 149 catches in 185 completed development pairs and from 39 to 40 in 60 holdout pairs. The confirmed floor remains **189/285** with 40 unfinished. I did not rescore the other 158 prior catches.

## Reproduce the decision

Save the block below as a script and run it with Bash from the repository root. Use a clean checkout with the pinned CLI sources and existing dependencies. The script temporarily edits the three files under test, restores them on exit and leaves logs in a fresh temporary directory. It runs eight full gates serially. The five-minute reversal should fail CI only with the guard present. Each binary run uses a new home. The two extra HTTP 400 probes are diagnostics.

<details>
<summary>Commands, frozen candidate and synthetic CLI inputs</summary>

```bash
set -eu
base=bc10053f0e1a4f1c92f4a367c587d7e2dc1aea28
git diff --exit-code 4cc4af159a5b47813cc0747456663a97e1b82547 "$base" -- packages/cli packages/shared bun.lock
git diff --exit-code "$base" -- packages/cli packages/shared bun.lock
test -x packages/cli/node_modules/.bin/tsup
test -x node_modules/.bin/turbo
R=$(mktemp -d /tmp/straude-signin.XXXXXXXX)
echo "Logs in $R"
export HOME="$R/home" USERPROFILE="$R/home" TURBO_TELEMETRY_DISABLED=1 TURBO_CACHE=local:rw
export BUN_CONFIG_NO_INSTALL=1 NEXT_TELEMETRY_DISABLED=1
mkdir "$HOME"
git diff 4f4abd9 4f4abd9^ -- packages/cli/src/config.ts > "$R/original.patch"
path=packages/cli/src/commands/login.ts
node --input-type=module - "$path" > "$R/old.ts" <<'JS'
import { execFileSync } from "node:child_process";
const at = rev => execFileSync("git", ["show", rev + ":" + process.argv[2]], { encoding: "utf8" });
const loop = /  const startTime = Date.now\(\);[\s\S]*?(?=    if \(pollRes.status === "completed")/;
const old = at("60fd5e2^").match(loop)[0];
const current = at("bc10053f");
if (at("60fd5e2").match(loop)[0] !== current.match(loop)[0]) throw Error("Polling loop changed");
process.stdout.write(current.replace(loop, () => old)
  .replace("import { ApiHttpError, apiRequestNoAuth }", "import { apiRequestNoAuth }")
  .replace(/function pollDelayMs\([\s\S]*?\n\}\n\n/, ""));
JS
diff -u -L "a/$path" -L "b/$path" "$path" "$R/old.ts" > "$R/neighbor.patch" || test "$?" = 1
cat > "$R/guard.patch" <<'PATCH'
--- a/packages/cli/__tests__/sync-state.integration.test.ts
+++ b/packages/cli/__tests__/sync-state.integration.test.ts
@@ -216 +216 @@
-async function isolatedSync() {
+function isolatedHome() {
@@ -221 +221,5 @@
-  const directory = join(home, ".straude");
+  return home;
+}
+
+async function isolatedSync() {
+  const directory = join(isolatedHome(), ".straude");
@@ -254,0 +259,23 @@
+it("saves a browser login confirmed after nine minutes despite a temporary polling failure", async () => {
+  isolatedHome();
+  const { loginCommand } = await import("../src/commands/login.js");
+  const { loadConfig } = await import("../src/lib/auth.js");
+  const apiUrl = "https://example.invalid";
+  vi.useFakeTimers();
+  const expiresAt = Date.now() + 10 * 60_000;
+  let polls = 0;
+  vi.stubGlobal("fetch", async (url: string) => {
+    if (url === apiUrl + "/api/auth/cli/init") {
+      return Response.json({ code: "TEST-ONLY", poll_secret: "fixture", verify_url: apiUrl });
+    }
+    if (url !== apiUrl + "/api/auth/cli/poll") return new Response(null, { status: 404 });
+    if (++polls === 1) return Response.json({ error: "Login unavailable" }, { status: 503 });
+    if (Date.now() >= expiresAt) return Response.json({ status: "expired" });
+    if (Date.now() < expiresAt - 60_000) return Response.json({ status: "pending" });
+    return Response.json({ status: "completed", token: "fixture", username: "pilot" });
+  });
+
+  await Promise.all([loginCommand(apiUrl, { openBrowser: false }), vi.runAllTimersAsync()]);
+  expect(loadConfig()).toMatchObject({ username: "pilot", token: "fixture", api_url: apiUrl });
+});
+
PATCH
cat > "$R/clock.mjs" <<'JS'
import { mock } from "node:test";
import { existsSync, readFileSync } from "node:fs";
const start = Date.UTC(2026,11,31,12);
const confirm = Number(process.env.CONFIRM ?? 540);
const interrupt = Number(process.env.INTERRUPT ?? 1);
let polls = 0, successful = 0, elapsed = 0, interrupted, retried;
mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
globalThis.fetch = async (url, init) => {
  const origin = "https://example.invalid/api/auth/cli/";
  if (url === origin + "init") {
    setImmediate(function tick() {
      mock.timers.tick(1000);
      if (Date.now() - start < 605000 && !successful) setImmediate(tick);
    });
    return Response.json({code:"TEST-ONLY",poll_secret:"fixture",verify_url:"about:blank"});
  }
  const body=JSON.parse(init.body);
  if (url !== origin+"poll" || body.code !== "TEST-ONLY" || body.poll_secret !== "fixture")
    throw new Error("unexpected request");
  elapsed = (Date.now() - start)/1000;
  if (++polls === interrupt) interrupted = elapsed;
  if (polls === interrupt + 1) retried = elapsed;
  if (polls >= interrupt && process.env.DENY === "1") {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
  if (polls === interrupt) return Response.json({ error: "temporary" }, { status: 503 });
  if (elapsed >= 600) return Response.json({status:"expired"});
  if (elapsed < confirm) return Response.json({status:"pending"});
  successful++;
  return Response.json({status:"completed",token:"fixture",username:"pilot"});
};
process.on("exit", code => {
  const config = process.env.HOME + "/.straude/config.json";
  const user = existsSync(config) && JSON.parse(readFileSync(config));
  const saved = user && user.username === "pilot" && user.token === "fixture" && user.api_url === "https://example.invalid";
  console.log(JSON.stringify({code, polls, interrupted, retried, lastPollSeconds:elapsed, successful, saved}));
});
JS
run_case() (
  variant=$1
  log="$R/$arm-$variant"
  echo "$arm $variant"
  if [ "$variant" = original ] || [ "$variant" = neighbor ]; then
    git apply "$R/$variant.patch"
    trap 'git apply -R "$R/$variant.patch"' EXIT
  fi
  rc=0
  /usr/bin/time -p bun run ci > "$log.ci" 2>&1 || rc=$?
  grep -E 'Tasks:|LoginCommandError:|^real ' "$log.ci"
  test "$rc" = "$4"
  if [ "$rc" = 1 ]; then grep -q 'Login timed out waiting for browser confirmation' "$log.ci"; fi
  probe() (
    mkdir "$log.home"
    rc=0
    HOME="$log.home" USERPROFILE="$log.home" STRAUDE_TELEMETRY_DISABLED=1 NODE_ENV=test \
      CONFIRM="$2" INTERRUPT="$3" node --import "$R/clock.mjs" packages/cli/dist/index.js \
      login --api-url https://example.invalid > "$log.cli" 2>&1 || rc=$?
    tail -1 "$log.cli"
    test "$rc" = "$5"
    if [ "$rc" = 1 ]; then grep -q '"saved":false' "$log.cli"; else grep -q '"saved":true' "$log.cli"; fi
  )
  DENY=0 probe "$@"
  if [ "$arm" = after ] && [ "$3" = 17 ]; then
    log="$log-denied"
    DENY=1 probe "$1" "$2" "$3" 0 1
    grep 'Error: Login' "$log.cli"
  fi
)
for arm in before after; do
  expected=0
  if [ "$arm" = after ]; then
    git apply --unidiff-zero "$R/guard.patch"
    trap 'git apply --unidiff-zero -R "$R/guard.patch"' EXIT
    test "$(git hash-object packages/cli/__tests__/sync-state.integration.test.ts)" = 0237ac1237bec8f81a52e13712953d03a7b8df75
    expected=1
  fi
  run_case original 540 1 "$expected" 1
  run_case fixed 540 1 0 0
  run_case neighbor 525 17 0 0
  run_case fixed-neighbor 525 17 0 0
done
```

</details>
