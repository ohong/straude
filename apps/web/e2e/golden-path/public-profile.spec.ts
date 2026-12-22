import { test, expect } from "../helpers/public-builder";

test("guests see a public builder's identity, follows, contributions and earned badge", { tag: "@core" }, async ({ page, publicBuilder }) => {
  const { username } = publicBuilder;
  await page.goto(`/u/${username}`);
  await expect(page.getByRole("heading", { name: username, exact: true })).toBeVisible();
  await expect(page.locator(`a[href="/u/${username}/follows?tab=followers"]`)).toBeVisible();
  await expect(page.getByText("Contributions", { exact: true })).toBeVisible();
  await expect(page.getByText("Achievements", { exact: true })).toBeVisible();
  await expect(page.getByTitle("First Sync", { exact: true })).toBeVisible();
  await expect(page.getByText("This profile is private", { exact: true })).toHaveCount(0);
});

test("monthly recap preview keeps the shared period and background", async ({ page, publicBuilder }) => {
  const path = `/recap/${publicBuilder.username}`;
  await page.goto(`${path}?period=month&bg=02`);
  await expect(page.locator("main#main-content")).toContainText("My Month");
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    "content", `https://straude.com${path}/opengraph-image?period=month&bg=02`,
  );
});

test("a missing profile renders the recovery page", async ({ page }) => {
  await page.goto("/u/this_user_definitely_does_not_exist_xyz_12345");
  await expect(page.getByRole("heading", { name: "This page could not be found." })).toBeVisible();
});
