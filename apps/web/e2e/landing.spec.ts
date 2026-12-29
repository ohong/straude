import { test, expect } from "@playwright/test";

test.describe("Landing page", () => {
  test("renders without hydration errors", async ({ page }) => {
    const hydrationErrors: string[] = [];

    page.on("console", (msg) => {
      const text = msg.text();
      if (
        text.includes("hydrat") ||
        text.includes("did not match") ||
        text.includes("server rendered HTML")
      ) {
        hydrationErrors.push(text);
      }
    });

    page.on("pageerror", (error) => hydrationErrors.push(error.message));
    await page.goto("/");
    // The consent dialog mounts only after hydration. Exercise its React handler.
    const consent = page.getByRole("dialog", { name: "Cookie consent" });
    await consent.getByRole("button", { name: "Accept essential" }).click();
    await expect(consent).toBeHidden();

    expect(hydrationErrors).toEqual([]);
  });

  test("does not expose internal jargon", async ({ page }) => {
    await page.goto("/");
    const body = await page.textContent("body");
    expect(body).not.toContain("Social proof");
    expect(body).not.toContain("The product");
  });

  test("follows the system dark theme on public pages", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });

    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await page.goto("/signup");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
});
