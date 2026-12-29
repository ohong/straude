import { test, expect, type Page } from "@playwright/test";

function verifyUrl(code: string) {
  return `/cli/verify?code=${encodeURIComponent(code)}&verify_secret=test-verify-secret`;
}

async function openSignedOutVerifyPage(page: Page, code: string) {
  await page.goto(verifyUrl(code));
  // This button appears after the profile request confirms the signed-out state.
  const signIn = page.getByRole("button", { name: "Sign in to authorize" });
  await expect(signIn).toBeVisible();
  return signIn;
}

test.describe("CLI verify page", () => {
  test("page loads with authorization heading", async ({ page }) => {
    await openSignedOutVerifyPage(page, "TEST1234");

    await expect(page.locator("h1")).toContainText("Authorize CLI");
  });

  test("displays the authorization code from URL", async ({ page }) => {
    const testCode = "ABCD1234";
    await openSignedOutVerifyPage(page, testCode);

    await expect(page.getByText(testCode)).toBeVisible();
    await expect(
      page.getByText("Your authorization code:")
    ).toBeVisible();
  });

  test("unauthenticated user can sign in to authorize", async ({
    page,
  }) => {
    const signIn = await openSignedOutVerifyPage(page, "TEST1234");
    await expect(signIn).toBeEnabled();
  });

  test("sign-in preserves the CLI request through signup and login", async ({ page }) => {
    const returnTo = verifyUrl("TEST1234");
    await page.goto(returnTo);
    await page.getByRole("button", { name: "Sign in to authorize" }).click();
    await expect(page).toHaveURL(/\/login\?/);
    expect(new URL(page.url()).searchParams.get("next")).toBe(returnTo);

    await page.getByRole("link", { name: "Sign up", exact: true }).click();
    await expect(page).toHaveURL(/\/signup\?/);
    expect(new URL(page.url()).searchParams.get("next")).toBe(returnTo);

    await page.getByRole("link", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(/\/login\?/);
    expect(new URL(page.url()).searchParams.get("next")).toBe(returnTo);
  });

  test("page without code param shows missing code message", async ({
    page,
  }) => {
    await page.goto("/cli/verify");
    await page.waitForLoadState("domcontentloaded");

    await expect(
      page.getByText("No authorization code provided")
    ).toBeVisible();
  });
});
