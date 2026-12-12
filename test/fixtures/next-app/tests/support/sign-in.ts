import type { Page } from "@playwright/test";

export async function signIn(page: Page) {
  await page.goto("/sign-in?next=/dashboard");
}
