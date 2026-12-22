import { expect, test, type APIResponse, type Locator } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import type { UsageSubmitRequestV2, UsageSubmitResponseV2 } from "@straude/shared/usage-protocol";
import { createHash, randomUUID } from "node:crypto";
import { loadWebEnv } from "./perf/env";

function shift(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString().slice(0, 10);
}

function counters(cost: number, input: number, output = 0) {
  return {
    cost_usd: cost,
    input_tokens: input,
    output_tokens: output,
    reasoning_output_tokens: 0,
    cache_creation_tokens: 0,
    cache_read_tokens: 0,
    total_tokens: input + output,
  };
}

function agent(tool: string, model: string, cost: number, input: number, output = 0) {
  const usage = counters(cost, input, output);
  return { agent: tool, models: [model], ...usage, model_breakdown: [{ model, ...usage }] };
}

async function json<T>(response: APIResponse): Promise<T> {
  const body = await response.json();
  expect(response.status(), JSON.stringify(body)).toBe(200);
  return body as T;
}

async function expectPeriod(period: Locator, start: string, end: string, value: string, active: number, elapsed: number) {
  await expect(period).toContainText(start);
  await expect(period).toContainText(end);
  await expect(period.getByText(value, { exact: true })).toBeVisible();
  const activeDays = period.getByText("Active days", { exact: true }).locator("..").locator("dd");
  await expect(activeDays).toHaveText(String(active));
  await expect(period.getByText(`1 of ${elapsed} days received`, { exact: true })).toBeVisible();
}

async function expectUnobscuredHeading(review: Locator) {
  const heading = review.getByRole("heading", { name: "Weekly review", exact: true });
  await expect(heading).toBeInViewport();
  await expect.poll(() => heading.evaluate((element) => {
    const { left, top, height } = element.getBoundingClientRect();
    const hit = document.elementFromPoint(left + 1, top + height / 2);
    return hit !== null && element.contains(hit);
  })).toBe(true);
}

function breakdownRow(table: Locator, name: string | RegExp) {
  const header = table.page().getByRole("rowheader", { name, exact: true });
  return table.getByRole("row").filter({ has: header });
}

test("opens the personal weekly review from Usage and reconciles the elapsed UTC weeks", { tag: "@core" }, async ({ browser, context, page, request, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const env = loadWebEnv();
  for (const url of [baseURL, env.NEXT_PUBLIC_SUPABASE_URL]) {
    if (!url || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)) {
      throw new Error("Weekly review E2E requires loopback app and Supabase URLs.");
    }
  }
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const elapsed = (now.getUTCDay() + 6) % 7 + 1;
  const monday = shift(today, 1 - elapsed);
  const previousMonday = shift(monday, -7);
  const previousEnd = shift(today, -7);

  const createdUsers: string[] = [];
  const otherSession = await browser.newContext({ baseURL });
  let workspaceId: string | undefined;
  let failed = false;

  async function signIn(session: typeof context, displayName: string, isPublic: boolean) {
    const id = randomUUID();
    const email = `review-${id}@example.test`;
    const password = randomUUID();
    const username = `review_${id.slice(0, 8)}`;
    expect((await admin.auth.admin.createUser({ id, email, password, email_confirm: true })).error).toBeNull();
    createdUsers.push(id);
    expect((await admin.from("users").upsert({
      id,
      username,
      display_name: displayName,
      is_public: isPublic,
      onboarding_completed: true,
      timezone: "UTC",
    })).error).toBeNull();

    const jar = new Map<string, string>();
    const db = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (cookies: { name: string; value: string }[]) => {
          for (const { name, value } of cookies) jar.set(name, value);
        },
      },
    });
    expect((await db.auth.signInWithPassword({ email, password })).error).toBeNull();
    await session.addCookies([...jar].map(([name, value]) => ({ name, value, url: baseURL!, sameSite: "Lax" })));
    return { id, username };
  }

  try {
    const owner = await signIn(context, "Example Builder", false);
    const other = await signIn(otherSession, "Example Colleague", true);
    const priorAgents = [
      agent("claude", "claude-sonnet-5", 5.25, 3000, 800),
      agent("codex", "gpt-5.6", 2, 2000, 200),
    ];
    const excludedDay = elapsed === 7 ? shift(previousMonday, -1) : shift(previousEnd, 1);
    expect((await admin.from("daily_usage").insert([
      {
        user_id: owner.id, date: previousMonday, ...counters(10.25, 5000, 1000),
        models: priorAgents.flatMap((item) => item.models),
        model_breakdown: priorAgents.flatMap((item) => item.model_breakdown),
        is_verified: true,
      },
      { user_id: owner.id, date: excludedDay, ...counters(90, 9000), models: [], model_breakdown: [], is_verified: true },
      { user_id: other.id, date: previousMonday, ...counters(0, 950), models: [], model_breakdown: [], is_verified: true },
    ])).error).toBeNull();
    const priorDevice = randomUUID();
    expect((await admin.from("usage_agent_daily").insert(priorAgents.map((item) => ({
      user_id: owner.id, date: previousMonday, device_id: priorDevice, ...item,
      content_hash: "a".repeat(64), collector: {},
    })))).error).toBeNull();

    const personalAgent = agent("codex", "gpt-5.6", 23.5, 2000, 700);
    const payload: UsageSubmitRequestV2 = {
      protocol_version: 2,
      request_id: randomUUID(),
      source: "web",
      timezone: "UTC",
      installation: { id: randomUUID(), name: "Example Personal Device" },
      collector: { name: "web-import", version: "1", pricing_mode: "online" },
      entries: [{
        date: today,
        content_hash: createHash("sha256").update(JSON.stringify(personalAgent)).digest("hex"),
        agents: [personalAgent],
      }],
    };
    async function submit() {
      return json<UsageSubmitResponseV2>(await context.request.post("/api/usage/submit", { data: payload }));
    }
    const first = await submit();
    expect(first.outcomes).toMatchObject([{ date: today, status: "committed" }]);
    const { data: receipt, error: receiptError } = await admin.from("usage_submission_outcomes").select("created_at")
      .eq("user_id", owner.id).eq("request_id", payload.request_id).single();
    expect(receiptError).toBeNull();
    if (!receipt) throw new Error("The committed personal submission has no receipt.");

    const work = await json<{ workspace: { id: string } }>(
      await context.request.post("/api/workspaces", { data: { name: "Example Workshop" } }),
    );
    workspaceId = work.workspace.id;
    const installation = randomUUID();
    const { source } = await json<{ source: { id: string } }>(
      await context.request.post(`/api/workspaces/${workspaceId}/sources`, {
        data: { name: "Example Work Device", work_only: true, installation_id: installation },
      }),
    );
    expect((await admin.from("workspace_sources").update({ start_date: today }).eq("id", source.id)).error).toBeNull();
    const workReceipt = await json<{ accepted_days: number }>(await context.request.post(`/api/workspaces/${workspaceId}/sync`, {
      data: {
        source_id: source.id, installation_id: installation, timezone: "UTC",
        entries: [{ date: today, agents: [agent("claude", "private-workspace-model", 888, 8800)] }],
      },
    }));
    expect(workReceipt.accepted_days).toBe(1);

    await page.setViewportSize({ width: 1440, height: 1050 });
    await page.goto("/usage");
    await expect(page.getByRole("heading", { name: "Usage", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Breakdown", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("usage-before-weekly-review.png"), fullPage: true, animations: "disabled" });

    const link = page.getByRole("link", { name: "Weekly review", exact: true });
    await expect(link).toHaveAttribute("href", "/recap#weekly-review");
    await link.click();
    await expect(page).toHaveURL("/recap#weekly-review");

    const review = page.getByRole("region", { name: "Weekly review", exact: true });
    await expectUnobscuredHeading(review);
    const current = review.getByRole("region", { name: "This week", exact: true });
    const previous = review.getByRole("region", { name: "Same weekdays last week", exact: true });
    await expectPeriod(current, monday, today, "$23.50", 1, elapsed);
    await expectPeriod(previous, previousMonday, previousEnd, "$10.25", 1, elapsed);
    await expect(review.getByText("+$13.25", { exact: true })).toBeVisible();
    await expect(review.getByText(/UTC/).first()).toBeVisible();

    const tools = review.getByRole("table", { name: "Tools", exact: true });
    const models = review.getByRole("table", { name: "Models", exact: true });
    const codexValues = breakdownRow(tools, "Codex").getByRole("cell");
    await expect(codexValues.nth(0).getByText("$23.50", { exact: true })).toBeVisible();
    await expect(codexValues.nth(0).getByText("+$21.50 change", { exact: true })).toBeVisible();
    await expect(codexValues.nth(1)).toHaveText("$2.00");
    await expect(breakdownRow(tools, "Claude Code").getByRole("cell")).toHaveText(["Unrecorded", "$5.25"]);
    const modelValues = breakdownRow(models, "gpt-5.6").getByRole("cell");
    await expect(modelValues.nth(0).getByText("$23.50", { exact: true })).toBeVisible();
    await expect(modelValues.nth(0).getByText("+$21.50 change", { exact: true })).toBeVisible();
    await expect(modelValues.nth(1)).toHaveText("$2.00");
    await expect(breakdownRow(models, "claude-sonnet-5").getByRole("cell")).toHaveText(["Unrecorded", "$5.25"]);
    await expect(breakdownRow(tools, "Unattributed").getByRole("cell")).toHaveText(["$0.00", "$3.00"]);
    await expect(breakdownRow(models, "Unattributed").getByRole("cell")).toHaveText(["$0.00", "$3.00"]);
    await expect(review).not.toContainText("private-workspace-model");
    await expect(review).not.toContainText("$888.00");

    const coverage = review.getByRole("region", { name: "Sync coverage", exact: true });
    const receiptTime = coverage.locator(`time[datetime="${receipt.created_at}"]`);
    await expect(coverage.getByText("Last personal usage received", { exact: true })).toBeVisible();
    await expect(receiptTime).toBeVisible();
    await expect(coverage.locator(`time[datetime="${today}"]`)).toBeVisible();
    if (elapsed > 1) await expect(coverage.getByText(/changes may reflect sync gaps/)).toBeVisible();

    const replay = await submit();
    expect(replay.outcomes).toMatchObject([{ date: today, status: "unchanged", result: first.outcomes[0]?.result }]);
    await page.reload();
    await expect(receiptTime).toBeVisible();
    await expectPeriod(current, monday, today, "$23.50", 1, elapsed);
    await expectUnobscuredHeading(review);
    await page.screenshot({ path: testInfo.outputPath("weekly-review-desktop.png"), animations: "disabled" });

    const card = page.getByRole("region", { name: "Share card", exact: true });
    await expect(card.getByRole("region", { name: "Recap card" })).toContainText("My Weekly Coding Agent Stats");
    await card.getByRole("button", { name: "This Month", exact: true }).click();
    await expect(card.getByRole("region", { name: "Recap card" })).toContainText("My Monthly Coding Agent Stats");
    await expect(card.getByRole("button", { name: "Copy Link", exact: true })).toBeDisabled();
    await expectPeriod(current, monday, today, "$23.50", 1, elapsed);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/usage");
    await link.click();
    await expect(page).toHaveURL("/recap#weekly-review");
    await expectUnobscuredHeading(review);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(current.getByText("$23.50", { exact: true })).toBeVisible();
    await expect(previous.getByText("$10.25", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("weekly-review-mobile.png"), animations: "disabled" });

    const otherPage = await otherSession.newPage();
    await otherPage.goto("/recap#weekly-review");
    const otherReview = otherPage.getByRole("region", { name: "Weekly review", exact: true });
    const otherCurrent = otherReview.getByRole("region", { name: "This week", exact: true });
    const otherPrevious = otherReview.getByRole("region", { name: "Same weekdays last week", exact: true });
    await expect(otherCurrent.getByText("No usage received", { exact: true })).toBeVisible();
    await expect(otherCurrent.getByText(`0 of ${elapsed} days received`, { exact: true })).toBeVisible();
    await expectPeriod(otherPrevious, previousMonday, previousEnd, "$0.00", 1, elapsed);
    await expect(otherReview.getByText("A comparison needs usage from both periods.")).toBeVisible();
    await expect(otherReview).not.toContainText("$23.50");
    await expect(otherReview).not.toContainText("gpt-5.6");
    const otherCoverage = otherReview.getByRole("region", { name: "Sync coverage", exact: true });
    await expect(otherCoverage.getByText("Unknown", { exact: true })).toBeVisible();
    await expect(otherCoverage.locator(`time[datetime="${previousMonday}"]`)).toBeVisible();
    await expect(otherCoverage.getByRole("link", { name: "CLI setup guide" })).toHaveAttribute("href", "/cli");

    expect((await admin.from("daily_usage").insert({
      user_id: other.id, date: today, ...counters(0, 0), models: [],
    })).error).toBeNull();
    await otherPage.reload();
    await expectPeriod(otherCurrent, monday, today, "$0.00", 0, elapsed);
    await expectPeriod(otherPrevious, previousMonday, previousEnd, "$0.00", 1, elapsed);

    expect((await request.get("/api/recap")).status()).toBe(401);
    expect((await request.get(`/recap/${owner.username}`)).status()).toBe(404);
    await otherPage.goto(`/recap/${other.username}`);
    await expect(otherPage.getByText(`@${other.username}`, { exact: true })).toBeVisible();
    await expect(otherPage.getByRole("region", { name: "Weekly review", exact: true })).toHaveCount(0);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    const cleanup = await Promise.allSettled([
      otherSession.close(),
      (async () => {
        if (workspaceId) expect((await admin.from("workspaces").delete().eq("id", workspaceId)).error).toBeNull();
        for (const id of createdUsers) expect((await admin.auth.admin.deleteUser(id)).error).toBeNull();
      })(),
    ]);
    const failures = cleanup.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
    if (failures.length) {
      const error = new AggregateError(failures, "Weekly review E2E cleanup failed");
      if (failed) console.error(error);
      else throw error;
    }
  }
});
