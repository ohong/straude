import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const dir = path.resolve(__dirname, "../../../../supabase/migrations");
const sql = readdirSync(dir).filter(file => file.endsWith(".sql")).sort()
  .map(file => readFileSync(path.join(dir, file), "utf8").replace(/--[^\n]*/g, ""))
  .join("\n").replace(/\s+/g, " ").toLowerCase();

// Check each replacement. A later repair cannot protect a database mid-upgrade.
const functions = [...sql.matchAll(/create (?:or replace )?function (?:public\.)?(\w+)\s*\([^;]*?\bas (\$\w*\$)(.*?)\2/g)]
  .map(([, name, , body]) => ({ name, body }));

it("preserves profile provisioning whenever a signup trigger is redefined", () => {
  const triggers = [...sql.matchAll(/after insert on auth\.users [^;]*?execute (?:function|procedure) (?:public\.)?(\w+)\(/g)];
  expect(triggers.length).toBeGreaterThan(0);
  for (const [, trigger] of triggers) {
    const definitions = functions.filter(fn => fn.name === trigger);
    expect(definitions.length, trigger).toBeGreaterThan(0);
    for (const { body } of definitions) {
      expect(body, trigger).toMatch(/\binsert into (?:public\.)?users\b[^;]*\bnew\.id\b/);
    }
  }
});

it("keeps account removal atomic and clears public links without cascading auth deletion", () => {
  const removals = functions.filter(({ body }) => /update (?:public\.)?users set [^;]*\bdeleted_at\s*=/.test(body));
  expect(removals.length).toBeGreaterThan(0);
  for (const { name, body } of removals) {
    expect(body, name).not.toMatch(/delete from auth\.users\b/);
    expect(body, name).toMatch(/update auth\.users set [^;]*\bbanned_until\s*=[^;]+; if not found then raise\b/);
    const fields = body.match(/update (?:public\.)?users set ([^;]+?) where /)?.[1] ?? "";
    for (const field of ["link", "avatar_url", "team_url", "team_favicon_url"]) {
      expect(fields, name).toMatch(new RegExp("\\b" + field + "\\s*=\\s*null\\b"));
    }
  }
});

it("serializes writes to a user-day before reading receipts and never replaces an accepted receipt", () => {
  const writers = functions.filter(fn => /insert into (?:public\.)?usage_submission_outcomes\b/.test(fn.body));
  expect(writers.length).toBeGreaterThan(0);
  for (const { name, body } of writers) {
    const receipt = body.search(/from (?:public\.)?usage_submission_outcomes\b/);
    expect(receipt, name).toBeGreaterThan(0);
    expect(body.slice(0, receipt), name).toMatch(/pg_advisory_xact_lock\([^;]*user_id\b[^;]*date\b/);
    expect(body, name).not.toMatch(/(?:delete from|update) (?:public\.)?usage_submission_outcomes\b/);
    expect(body, name).not.toMatch(/'status',\s*'(?:committed|unchanged)'[^;]*?'error',\s*jsonb_build_object\(/);
    for (const [, title] of body.matchAll(/\btitle\s*=\s*(case .*? end|excluded\.title)/g)) {
      expect(title, name).toMatch(/\busage_generated_title\b/);
    }
  }
});

it("does not restore broad client access after column grants or lose the server's usage writes", () => {
  const grants = new Set<string>();
  // Follow table privileges in migration order. A column privilege never implies a table grant.
  for (const [, verb, privileges, table, roles] of sql.matchAll(/\b(grant|revoke) ([^;]+?) on (?:table )?(?:public\.)?(\w+) (?:to|from) ([\w, ]+);/g)) {
    for (const role of roles.split(/,\s*/)) {
      for (const privilege of privileges.replace(/\([^)]*\)/g, "(columns)").split(/,\s*/)) {
        for (const op of privilege.startsWith("all") ? ["select", "insert", "update", "delete"] : [privilege]) {
          const key = [role, op, table].join(" ");
          if (verb === "grant") grants.add(key);
          else grants.delete(key);
        }
      }
    }
  }
  for (const role of ["anon", "authenticated", "public"]) {
    for (const table of ["users", "daily_usage"]) expect(grants).not.toContain(role + " select " + table);
    for (const table of ["direct_messages", "daily_usage", "device_usage", "posts"]) {
      for (const op of ["insert", "update"]) expect(grants).not.toContain([role, op, table].join(" "));
    }
  }
  for (const table of ["daily_usage", "device_usage", "posts"]) {
    for (const op of ["select", "insert", "update"]) expect(grants).toContain("service_role " + op + " " + table);
  }
});
