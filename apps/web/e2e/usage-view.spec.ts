import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { createHash, randomUUID } from "node:crypto";
import { loadWebEnv } from "./perf/env";

const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
const today = new Date().toISOString().slice(0, 10);

const dayLabel = (date: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

const hash = (seed: string) => createHash("sha256").update(seed).digest("hex");

const tokens = (input: number, output: number, reasoning: number, cacheCreation: number, cacheRead: number) => ({
  input_tokens: input,
  output_tokens: output,
  reasoning_output_tokens: reasoning,
  cache_creation_tokens: cacheCreation,
  cache_read_tokens: cacheRead,
  total_tokens: input + output + reasoning + cacheCreation + cacheRead,
});

const breakdownEntry = (
  model: string,
  t: ReturnType<typeof tokens>,
  cost: number,
) => ({
  model,
  input_tokens: t.input_tokens,
  output_tokens: t.output_tokens,
  reasoning_output_tokens: t.reasoning_output_tokens,
  cache_creation_tokens: t.cache_creation_tokens,
  cache_read_tokens: t.cache_read_tokens,
  cost_usd: cost,
});

test("usage view aggregates spend and tokens by tool, model and day", { tag: "@core" }, async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const env = loadWebEnv();
  for (const url of [env.NEXT_PUBLIC_SUPABASE_URL, baseURL]) {
    if (!url || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)) {
      throw new Error("Usage view E2E requires loopback app and Supabase URLs.");
    }
  }

  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const userId = randomUUID();
  const otherUserId = randomUUID();
  const deviceId = randomUUID();
  const email = `usage-${userId}@example.test`;
  const password = randomUUID();
  const username = `usage_${userId.slice(0, 8)}`;
  let anonContext: Awaited<ReturnType<typeof browser.newContext>> | null = null;
  let context: Awaited<ReturnType<typeof browser.newContext>> | null = null;

  const createdUserIds: string[] = [];
  let testFailed = false;

  try {
    expect((await admin.auth.admin.createUser({ id: userId, email, password, email_confirm: true })).error).toBeNull();
    createdUserIds.push(userId);
    expect((await admin.from("users").upsert({
      id: userId, username, display_name: "Usage Test", is_public: false,
      onboarding_completed: true, timezone: "UTC",
    })).error).toBeNull();

    expect((await admin.auth.admin.createUser({
      id: otherUserId, email: `usage-${otherUserId}@example.test`, password, email_confirm: true,
    })).error).toBeNull();
    createdUserIds.push(otherUserId);
    expect((await admin.from("users").upsert({
      id: otherUserId, username: `usage_${otherUserId.slice(0, 8)}`, display_name: "Other Usage Test",
      is_public: false, onboarding_completed: true, timezone: "UTC",
    })).error).toBeNull();

    const claudeTokens = tokens(1000, 500, 0, 200, 8300);
    const codexRecentTokens = tokens(2000, 1000, 500, 0, 16500);
    const codexOlderTokens = tokens(5000, 0, 0, 0, 0);
    const legacyTokens = tokens(100, 100, 300, 0, 0);
    const rows = [
      {
        user_id: userId, date: today, device_id: deviceId, agent: "claude",
        models: ["claude-opus-5-5"], ...claudeTokens, cost_usd: 12.5,
        model_breakdown: [breakdownEntry("claude-opus-5-5", claudeTokens, 12.5)],
        content_hash: hash("usage-view-claude"), collector: {},
      },
      {
        user_id: userId, date: shift(today, -1), device_id: deviceId, agent: "codex",
        models: ["gpt-6.2-sol"], ...codexRecentTokens, cost_usd: 30,
        model_breakdown: [breakdownEntry("gpt-6.2-sol", codexRecentTokens, 30)],
        content_hash: hash("usage-view-codex-recent"), collector: {},
      },
      {
        user_id: userId, date: shift(today, -10), device_id: deviceId, agent: "codex",
        models: ["gpt-6.2-sol"], ...codexOlderTokens, cost_usd: 7.25,
        model_breakdown: [breakdownEntry("gpt-6.2-sol", codexOlderTokens, 7.25)],
        content_hash: hash("usage-view-codex-older"), collector: {},
      },
      {
        user_id: userId, date: shift(today, -40), device_id: deviceId, agent: "legacy-unpartitioned",
        models: ["claude-sonnet-5"], ...legacyTokens, cost_usd: 5,
        model_breakdown: [{ model: "claude-sonnet-5", cost_usd: 4 }],
        content_hash: hash("usage-view-legacy"), collector: {},
      },
      {
        user_id: otherUserId, date: today, device_id: randomUUID(), agent: "opencode",
        models: ["other-member-model"], ...claudeTokens, cost_usd: 999,
        model_breakdown: [breakdownEntry("other-member-model", claudeTokens, 999)],
        content_hash: hash("usage-view-other-member"), collector: {},
      },
    ];
    expect((await admin.from("usage_agent_daily").insert(rows)).error).toBeNull();

    const jar = new Map<string, string>();
    const db = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (cookies: { name: string; value: string }[]) => {
          for (const cookie of cookies) jar.set(cookie.name, cookie.value);
        },
      },
    });
    expect((await db.auth.signInWithPassword({ email, password })).error).toBeNull();
    context = await browser.newContext({ baseURL, hasTouch: true });
    await context.addCookies([...jar].map(([name, value]) => ({ name, value, url: baseURL!, sameSite: "Lax" })));

    const page = await context.newPage();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/usage");

    const hero = page.locator("p.text-4xl");
    await expect(hero).toHaveText("$49.75");
    await expect(page.getByText("OpenCode", { exact: true })).toHaveCount(0);
    await expect(page.getByText("other-member-model", { exact: true })).toHaveCount(0);
    const toolSelect = page.getByRole("combobox", { name: "Tool", exact: true });
    await expect(toolSelect.locator("option")).toHaveText(["All tools", "Codex", "Claude Code", "Earlier syncs"]);
    await expect(page.getByText(/3 active days/)).toBeVisible();

    const codexRow = page.locator("dl").filter({ hasText: "Codex" });
    await expect(codexRow).toContainText("$37.25");
    const claudeRow = page.locator("dl").filter({ hasText: "Claude Code" });
    await expect(claudeRow).toContainText("$12.50");

    const totals = page.locator("dl").filter({ hasText: "Processed tokens" });
    await expect(totals).toContainText("35.0k");
    await expect(totals).toContainText("24.8k");
    await expect(totals).toContainText("8.0k");
    await expect(totals).toContainText("2.0k");
    await expect(totals).toContainText("75.2%");

    const plot = page.getByRole("group", { name: /^Inspect daily values by date/ });
    const tooltip = plot.getByRole("status");
    await plot.focus();
    await plot.press("End");
    await expect(tooltip).toContainText(dayLabel(today));
    await expect(tooltip).toContainText("$12.50");
    await plot.press("ArrowLeft");
    await expect(tooltip).toContainText(dayLabel(shift(today, -1)));
    await expect(tooltip).toContainText("$30.00");
    await plot.press("ArrowRight");
    await expect(tooltip).toContainText(dayLabel(today));
    await plot.press("Home");
    await expect(tooltip).toContainText(dayLabel(shift(today, -29)));
    await plot.press("Escape");
    await expect(tooltip).toBeEmpty();
    const plotBounds = await plot.boundingBox();
    expect(plotBounds).not.toBeNull();
    await plot.tap({ position: { x: Math.floor(plotBounds!.width) - 2, y: 40 } });
    await expect(tooltip).toContainText(dayLabel(today));
    await expect(tooltip).toContainText("$12.50");

    const modelTable = page.getByRole("table");
    const firstModelRow = modelTable.getByRole("row").nth(1);
    await expect(firstModelRow).toContainText("gpt-6.2-sol");
    await expect(firstModelRow).toContainText("$37.25");
    await expect(firstModelRow).toContainText("74.9%");

    await page.getByRole("button", { name: "7 days", exact: true }).click();
    await expect(hero).toHaveText("$42.50");
    await expect(page.getByText(/2 active days/)).toBeVisible();

    await page.getByRole("button", { name: "90 days", exact: true }).click();
    await expect(hero).toHaveText("$54.75");
    const legacyRow = page.locator("dl").filter({ hasText: "Earlier syncs" });
    await expect(legacyRow).toContainText("$5.00");
    await expect(
      modelTable.getByRole("row").filter({ hasText: "claude-sonnet-5" }),
    ).toContainText("$4.00");
    await expect(
      modelTable.getByRole("row").filter({ hasText: "Unattributed" }),
    ).toContainText("$1.00");

    await page.getByRole("button", { name: "Tokens", exact: true }).click();
    await expect(hero).toHaveText("35.5k");
    await expect(page).toHaveURL(/range=90&metric=tokens/);

    await page.getByRole("combobox", { name: "Tool", exact: true }).selectOption("codex");
    await expect(hero).toHaveText("25.0k");

    await page.getByRole("button", { name: "Day", exact: true }).click();
    const dayRegion = page.getByRole("region", { name: "Usage breakdown by day" });
    await expect(dayRegion).toBeVisible();
    await expect(
      dayRegion.getByRole("row").filter({ hasText: dayLabel(shift(today, -1)) }),
    ).toBeVisible();

    await page.goto("/usage?range=7&metric=tokens&ref=bookmark#top");
    await expect(page.getByRole("button", { name: "7 days", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Tokens", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(hero).toHaveText("30.0k");
    await page.getByRole("button", { name: "30 days", exact: true }).click();
    await expect(page).toHaveURL(/range=30&metric=tokens&ref=bookmark#top$/);
    await expect(hero).toHaveText("35.0k");
    await page.getByRole("button", { name: "Cost", exact: true }).click();
    await expect(page).toHaveURL(/range=30&metric=cost&ref=bookmark#top$/);
    await expect(hero).toHaveText("$49.75");

    const cost = page.getByRole("button", { name: "Cost", exact: true });
    const tokensButton = page.getByRole("button", { name: "Tokens", exact: true });
    await tokensButton.click();
    await expect(page).toHaveURL(/range=30&metric=tokens&ref=bookmark#top$/);
    const usageLink = page.getByRole("link", { name: "Usage", exact: true });
    await usageLink.click();
    await expect(page).toHaveURL("/usage");
    await expect(page.getByRole("button", { name: "30 days", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(cost).toHaveAttribute("aria-pressed", "true");
    await expect(hero).toHaveText("$49.75");

    await page.goBack();
    await expect(page).toHaveURL(/range=30&metric=tokens&ref=bookmark#top$/);
    await expect(tokensButton).toHaveAttribute("aria-pressed", "true");
    await expect(hero).toHaveText("35.0k");
    await page.goForward();
    await expect(page).toHaveURL("/usage");
    await expect(cost).toHaveAttribute("aria-pressed", "true");
    await expect(hero).toHaveText("$49.75");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(usageLink).toBeHidden();
    await page.getByRole("button", { name: "Profile menu" }).click();
    await expect(usageLink).toBeVisible();
    await expect(usageLink).toHaveAttribute("href", "/usage");

    anonContext = await browser.newContext({ baseURL });
    const anonPage = await anonContext.newPage();
    await anonPage.goto("/usage");
    await expect(anonPage).toHaveURL(/\/login/);
  } catch (error) {
    testFailed = true;
    throw error;
  } finally {
    const cleanup = await Promise.allSettled([
      context?.close(),
      anonContext?.close(),
      ...createdUserIds.map(async (id) => {
        expect((await admin.auth.admin.deleteUser(id)).error).toBeNull();
      }),
    ]);
    const failures = cleanup.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (failures.length > 0) {
      const error = new AggregateError(failures, "Usage view E2E cleanup failed");
      if (testFailed) console.error(error);
      else throw error;
    }
  }
});
