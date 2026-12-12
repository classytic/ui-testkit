// @covers src/styles/** public/brand/*.svg
import { test } from "@playwright/test";

test("products", async ({ page }) => {
  const id = "p1";
  await page.goto("/products");
  await page.goto(`/products/${id}?tab=info`);
});
