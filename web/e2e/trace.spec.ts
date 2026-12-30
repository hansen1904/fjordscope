import { drag, expect, FAILED, HOSTILE, INCOMPLETE, param, test } from "./fake-api";

const panel = ".fs-panel";

test("a failed trace says where the error started and why", async ({ page }) => {
  await page.goto(`/#/trace/${FAILED}?span=s1`);
  await expect(page.locator(panel)).toContainText("Passed on from");
  await page.getByRole("button", { name: /Error started in payment/ }).click();
  await expect.poll(() => param(page, "span")).toBe("s5");
  await expect(page.locator(panel)).toContainText("Error started here: request timed out");
  await expect(page.locator(panel)).toContainText("java.net.http.HttpTimeoutException");
  await page.getByRole("tab", { name: /Logs & events/ }).click();
  await expect(page.locator(".entry")).toHaveCount(3);
});

test("the flame graph can be zoomed and searched", async ({ page }) => {
  await page.goto(`/#/trace/${FAILED}?view=flame`);
  const reset = page.getByRole("button", { name: "Reset zoom" });
  await expect(reset).toBeDisabled();
  await drag(page, ".flame-body", 0.05, 0.25);
  await expect(reset).toBeEnabled();
  await reset.click();
  await expect(reset).toBeDisabled();
  await page.getByLabel("Find span").fill("cardpay");
  await page.keyboard.press("Enter");
  await expect(page.locator(panel)).toContainText("api.cardpay.example");
});

test("the waterfall folds repeated calls", async ({ page }) => {
  await page.goto(`/#/trace/${FAILED}?view=waterfall`);
  const rows = page.getByRole("treeitem");
  await expect(rows).toHaveCount(6);
  await expect(page.getByText("SELECT stock × 4")).toBeVisible();
  await page.getByRole("button", { name: "Unfold" }).click();
  await expect(rows).toHaveCount(10);
  await page.getByRole("button", { name: "Fold", exact: true }).first().click();
  await expect(rows).toHaveCount(1);
});

test("the waterfall compares each span with how long it usually takes", async ({ page }) => {
  await page.goto(`/#/trace/${FAILED}`);
  const row = (name: string) => page.getByRole("treeitem").filter({ hasText: name });
  await expect(row("cardpay").locator(".wf-num")).toHaveText([/650 ms/, "50 ms", "13× slower"]);
  await expect(row("SELECT stock").locator(".wf-num")).toHaveText([/120 ms/, "4 × 28 ms", "as usual"]);
  await expect(row("POST /charge").locator(".wf-num")).toHaveText([/680 ms/, "–", "–"]);
  await expect(page.getByRole("button", { name: /Error started in payment/ })).toContainText("took 650 ms, usually 50 ms");
});

test("an incomplete trace shows the spans without a parent", async ({ page }) => {
  await page.goto(`/#/trace/${INCOMPLETE}?view=waterfall`);
  await expect(page.getByText("This trace looks incomplete.")).toBeVisible();
  await expect(page.locator(".missing")).toContainText("Missing parent");
});

test("values from telemetry are never run as code", async ({ page }) => {
  await page.goto(`/#/trace/${HOSTILE}?span=s1`);
  await expect(page.locator(panel)).toContainText("<script>window.hacked=1</script>");
  await expect(page.locator(".trace-summary")).toContainText("<img src=x");
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
  expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});
