import { test } from "@playwright/test";
import { signIn } from "./support/sign-in.js";

test("orders", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard/orders#open");
});
