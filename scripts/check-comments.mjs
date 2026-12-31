import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ts from "typescript";

function scriptComments(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
  const ranges = new Map();
  function visit(node) {
    if (node.kind === ts.SyntaxKind.JsxText) return;
    for (const range of ts.getLeadingCommentRanges(source, node.pos) ?? []) ranges.set(range.pos, range.end);
    for (const range of ts.getTrailingCommentRanges(source, node.end) ?? []) ranges.set(range.pos, range.end);
    for (const child of node.getChildren(file)) visit(child);
  }
  visit(file);
  return [...ranges].sort(([a], [b]) => a - b);
}

function isDirective(value) {
  if (/^#!|^\/\/\/\s*<reference/.test(value)) return true;
  const body = value.replace(/^(?:\/[/\*]+|--|#)[\s*]*/, "");
  return /^(?:@license|@preserve|Copyright|SPDX-License-Identifier|@generated|Code generated)\b/i.test(body)
    || /^(?:eslint\b|@ts-(?:check|nocheck|expect-error|ignore)\b|@vitest-|prettier-ignore|istanbul ignore|v8 ignore)/.test(body)
    || /^(?:@jsx\b|@jsxImportSource\b|[#@]__PURE__|noqa\b|type: ignore|shellcheck\b|ruff:)/.test(body);
}

function comments(path, source) {
  if (/\.[cm]?[jt]sx?$/.test(path)) return scriptComments(path, source);
  const pattern = path.endsWith(".sql")
    ? /'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\//g
    : path.endsWith(".css")
      ? /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\//g
      : /\.(?:py|toml)$/.test(path)
        ? /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*/g
        : /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|(?<!\S)#[^\n]*/g;
  return [...source.matchAll(pattern)]
    .filter(([value]) => !/^['"]/.test(value))
    .map(({ index, 0: value }) => [index, index + value.length]);
}

const paths = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { encoding: "utf8" });
const baseline = JSON.parse(readFileSync(new URL("./comment-baseline.json", import.meta.url), "utf8"));
const list = process.argv.includes("--list");
for (const path of paths.split("\0")) {
  if (!/\.(?:[cm]?[jt]sx?|css|sql|py|ya?ml|toml|sh)$/.test(path) && path !== ".githooks/pre-push") continue;
  let source;
  try {
    source = readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") continue;
    throw error;
  }
  const found = [];
  for (const [start, end] of comments(path, source)) {
    const value = source.slice(start, end);
    if (isDirective(value)) continue;
    found.push({ line: source.slice(0, start).split("\n").length, value });
  }
  if (!found.length) continue;
  const digest = createHash("sha256").update(found.map(item => item.value).join("\n")).digest("hex");
  const allowed = baseline[path] === digest;
  delete baseline[path];
  if (list || !allowed) {
    for (const { line, value } of found) console.log(`${path}:${line}: ${value}`);
  }
  if (!allowed && found.length) {
    console.error(`${path}: remove new comments or shrink the reviewed baseline after deletions.`);
    process.exitCode = 1;
  }
  if (list && found.length) console.log(`${path}: ${found.length} comments, digest ${digest}`);
}
for (const path of Object.keys(baseline)) {
  console.error(`${path}: remove obsolete comment baseline entry.`);
  process.exitCode = 1;
}
