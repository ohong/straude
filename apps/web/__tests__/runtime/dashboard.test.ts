import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ActivationFunnel } from "@/app/admin/components/ActivationFunnel";
import { calendarSeries } from "@/app/admin/components/calendarSeries";
import { TopUsersTable } from "@/app/admin/components/TopUsersTable";

it("keeps a seven-day window across gaps and carries cumulative spend forward", () => {
  const rows = [
    { date: "2026-12-14", total: 20 },
    { date: "2026-12-18", total: 40 },
    { date: "2026-12-22", total: 70 },
  ];
  const week = calendarSeries(rows, "2026-12-21", 7, (date, previous) => ({
    date, total: previous?.total ?? 0,
  }));
  expect(week[0].date).toBe("2026-12-15");
  expect(week.at(-1)?.date).toBe("2026-12-21");
  expect(week.map((day) => day.total)).toEqual([20, 20, 20, 40, 40, 40, 40]);
});

it("compares usage and onboarding independently with signups", () => {
  const html = renderToStaticMarkup(createElement(ActivationFunnel, { data: [
    { stage: "signed_up", count: 100 },
    { stage: "onboarded", count: 50 },
    { stage: "first_usage", count: 70 },
  ] }));
  expect(html).toContain("50% of signups");
  expect(html).toContain("70% of signups");
});

it("shows the recorded activity date regardless of viewer timezone", () => {
  const html = renderToStaticMarkup(createElement(TopUsersTable, { users: [{
    user_id: "1", username: "sam", avatar_url: null, total_spend: 20,
    total_tokens: 100, usage_days: 1, last_active: "2026-12-21", signed_up: "2026-01-01T10:00:00Z",
  }] }));
  expect(html).toContain("Dec 21");
});
