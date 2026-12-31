// Use only an expendable git archive. See BUGS.md for the pinned tree and run order.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, openSync, closeSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { defineCases } from "./bug-replay/cases.mjs";

const [phase, ...numbers] = process.argv.slice(2);
const inventory = readFileSync(new URL("./bug-replay/development.tsv", import.meta.url), "utf8")
  .trim().split("\n").slice(1).map(line => line.split("\t"));
const pending = inventory.filter(row => ["pending", "interrupted"].includes(row[4])).map(row => +row[0]);
const selected = numbers.length ? numbers.map(Number) : phase === "baseline" ? pending : [];
if (!["baseline", "after"].includes(phase) || !selected.length || selected.some(n => !Number.isInteger(n) || n < 61 || n > 300)) {
  throw new Error("Use baseline [development case numbers] or after <development case numbers>");
}

const root = realpathSync(process.env.R ?? ".");
const lab = join(root, "lab");
if (!/^\/(?:private\/)?tmp\/straude-replay\.[\w-]+$/.test(root) || realpathSync(lab) !== lab || existsSync(join(lab, ".git"))) {
  throw new Error("R must point to a disposable /tmp/straude-replay.XXXXXX directory containing lab/");
}
const files = execFileSync("git", ["ls-tree", "-r", "--name-only", "031872ad1743c2e08ae945d60a9413c0723de594"], { encoding: "utf8" }).trim().split("\n");
const cases = new Map();
function mutate(no, group, suffix, ...edits) {
  if (!selected.includes(no)) return;
  const matches = files.includes(suffix) ? [suffix] : files.filter(f => f.endsWith("/" + suffix));
  if (matches.length !== 1 || /__tests__|\.test\.|\.spec\.|\.env|\.lock$/.test(matches[0])) {
    throw new Error("Check target for case " + no + " " + suffix);
  }
  const path = join(lab, matches[0]);
  if (realpathSync(path) !== path) throw new Error("Unexpected symlink " + path);
  const before = readFileSync(path, "utf8");
  let text = before;
  for (let i = 0; i < edits.length; i += 2) {
    const from = edits[i];
    const next = text.replace(from, edits[i + 1] ?? "");
    if (next === text || (typeof from === "string" && text.split(from).length !== 2)) {
      throw new Error("Re-port case " + no + " in " + matches[0]);
    }
    text = next;
  }
  const row = cases.get(no) ?? { group, files: [] };
  row.files.push({ path, before, text });
  cases.set(no, row);
}
defineCases(mutate, (no, reason) => cases.set(no, { reason }));

for (const no of selected) {
  const row = cases.get(no);
  if (!row) throw new Error("Unknown case " + no);
  if (row.reason) {
    console.log(no, "Excluded", row.reason);
    continue;
  }
  const result = join(root, "results", phase + "-" + no + ".json");
  if (existsSync(result)) throw new Error("Result already exists for " + no);
  const log = join(root, "logs", phase + "-" + no + ".log");
  const fd = openSync(log, "wx");
  try {
    for (const { path, text } of row.files) writeFileSync(path, text);
    const run = spawnSync("/usr/bin/time", ["-p", "bun", "run", "ci"], {
      cwd: lab, stdio: ["ignore", fd, fd],
    });
    const seconds = Number(readFileSync(log, "utf8").match(/^real\s+([0-9.]+)/m)?.[1]);
    if (!seconds || run.error || run.signal || run.status === null) throw new Error("Interrupted case " + no);
    const record = { no, group: row.group, status: run.status, seconds };
    writeFileSync(result, JSON.stringify(record));
    console.log(record);
  } finally {
    closeSync(fd);
    for (const { path, before } of row.files) writeFileSync(path, before);
  }
}
