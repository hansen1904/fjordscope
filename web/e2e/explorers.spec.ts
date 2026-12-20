import { drag, expect, param, test } from "./fake-api";

const rows = ".list tbody tr";
const selected = ".list tbody tr[aria-selected=true]";

test("the keyboard moves between logs and closes the panel", async ({ page }) => {
  await page.goto("/#/logs?range=30m&env=prod&f=level%3Derror");
  await page.locator(rows).first().click();
  await expect(page.locator(".fs-panel")).toContainText("HttpTimeoutException");
  const first = param(page, "sel");
  await page.keyboard.press("j");
  await expect.poll(() => param(page, "sel")).not.toBe(first);
  await page.keyboard.press("k");
  await expect.poll(() => param(page, "sel")).toBe(first);
  await page.keyboard.press("Escape");
  await expect(page.locator(".fs-panel")).toHaveCount(0);
  await page.keyboard.press("/");
  await expect(page.getByRole("textbox", { name: "Search" })).toBeFocused();
});

test("a copied link opens the same log", async ({ page }) => {
  await page.goto("/#/logs?range=30m&env=prod");
  await page.locator(rows).nth(5).click();
  const message = await page.locator(selected).locator("td").last().innerText();
  await page.locator(".fs-panel").getByRole("button", { name: "Copy link" }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto("about:blank");
  await page.goto(link);
  await expect(page.locator(selected)).toContainText(message);
  await expect(page.locator(".fs-panel")).toBeVisible();
});

test("log context stays in the environment of the log", async ({ page }) => {
  await page.goto("/#/logs?range=30m&env=prod&f=service%3Dpayment");
  await page.locator(rows).first().click();
  await expect(page.locator(".fs-panel")).toContainText("This log has no trace ID");
  await page.getByRole("tab", { name: "Context" }).click();
  await expect(page.locator(".context-row[aria-current=true]")).toHaveCount(1);
  await expect(page.locator(".context-row", { hasText: "staging" })).toHaveCount(0);
  const other = page.locator(".context-row[aria-current=false]").first();
  const message = await other.locator(".context-text").innerText();
  await other.click();
  await expect(page.locator(selected)).toContainText(message);
});

test("filters can be added, turned around and removed", async ({ page }) => {
  await page.goto("/#/logs?range=30m&env=prod");
  await page.getByRole("checkbox", { name: /checkout/ }).click();
  await expect.poll(() => param(page, "f")).toBe("service=checkout");
  await expect(page.locator(".list th", { hasText: "Service" })).toHaveCount(0);
  await expect(page.locator(rows).first()).toContainText("checkout");

  await page.locator(".chips").getByText("checkout").click();
  await expect.poll(() => param(page, "f")).toBe("-service=checkout");
  await expect(page.locator(rows, { hasText: "checkout" })).toHaveCount(0);

  await page.getByRole("button", { name: "Add filter" }).click();
  await page.getByLabel("Field", { exact: true }).fill("order.id");
  await page.getByLabel("Value", { exact: true }).fill("1001");
  await page.keyboard.press("Enter");
  await expect(page.locator(rows)).toHaveCount(1);
});

test("a search that can't be read shows why", async ({ page }) => {
  await page.goto("/#/logs?range=30m");
  await page.getByRole("textbox", { name: "Search" }).fill("foo:(");
  await page.getByRole("button", { name: "Run query" }).click();
  await expect(page.getByRole("alert")).toContainText("missing )");
});

test("dragging across the volume chart zooms in", async ({ page }) => {
  await page.goto("/#/logs?range=30m");
  await expect(page.locator(rows).first()).toBeVisible();
  await drag(page, ".fs-vol-plot", 0.5, 0.8);
  await expect.poll(() => Number(param(page, "to")) - Number(param(page, "from"))).toBeGreaterThan(300);
  expect(Number(param(page, "to")) - Number(param(page, "from"))).toBeLessThan(900);
});

test("spans can be sorted by duration, limited to roots and opened", async ({ page }) => {
  await page.goto("/#/traces?range=30m&env=prod");
  await page.getByRole("columnheader", { name: "Duration" }).getByRole("button").click();
  await expect(page.locator(rows).first()).toContainText("1.00 s");
  await page.getByRole("checkbox", { name: "Root spans only" }).click();
  await expect(page.locator(rows, { hasText: "POST /charge" })).toHaveCount(0);
  await page.locator(rows).first().click();
  await page.getByRole("link", { name: /Open full trace/ }).click();
  await expect(page.locator(".trace-summary")).toContainText("POST /orders");
});
