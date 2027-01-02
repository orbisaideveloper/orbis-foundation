import { expect, test } from "@playwright/test";

test("@smoke AI Test Lab cannot run from public preview", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/admin/ai-test", (route) => {
    calls += 1;
    return route.abort();
  });
  await page.goto("/preview");
  await page.getByRole("button", { name: /Models.*AI providers/ }).click();
  const lab = page.getByRole("region", { name: "Foundation AI Test Lab" });
  await expect(lab).toBeVisible();
  await expect(lab.getByRole("button", { name: "Open AI Test Lab" })).toBeDisabled();
  expect(calls).toBe(0);
  const box = await lab.boundingBox();
  const viewport = page.viewportSize();
  expect(box?.width || 0).toBeLessThanOrEqual(viewport?.width || 0);
});
