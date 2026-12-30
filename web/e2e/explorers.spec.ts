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

test("a picked span shows its whole trace, with every span", async ({ page }) => {
  await page.goto("/#/traces?range=30m&env=prod");
  await page.locator(rows, { hasText: "SELECT stock" }).first().click();
  const trace = page.getByRole("region", { name: "Whole trace" });
  await expect(trace).toContainText("9 spans · 4 services · 1.00 s");
  await expect(trace.getByRole("treeitem")).toHaveCount(10);
  await expect(trace.getByRole("treeitem", { selected: true })).toContainText("SELECT stock");
  await trace.getByRole("treeitem").filter({ hasText: "cardpay" }).click();
  await expect(page.locator(".fs-panel")).toContainText("Error started here: request timed out");
  await expect(trace.getByRole("treeitem")).toHaveCount(10);
});

test("a trace can be read without leaving the Traces page", async ({ page }) => {
  await page.goto("/#/traces?range=30m&env=prod");
  await page.locator(rows, { hasText: "SELECT stock" }).first().click();
  const trace = page.getByRole("region", { name: "Whole trace" });
  await expect(trace.getByRole("treeitem", { name: /cardpay/ })).toContainText("13× slower");
  await trace.getByText("Show time per service").click();
  await expect(trace.getByRole("columnheader", { name: "Self time" })).toBeVisible();
  await trace.getByPlaceholder("Find span").fill("cardpay");
  await page.keyboard.press("Enter");
  await expect(page.locator(".fs-panel")).toContainText("Error started here: request timed out");
  await page.keyboard.press("Escape");
  await expect(trace.getByPlaceholder("Find span")).toHaveValue("");
  await trace.getByRole("radio", { name: "Flame graph" }).click();
  await expect(trace.locator(".flame-bar")).not.toHaveCount(0);
  expect(await trace.locator(".flame").evaluate((f) => f.scrollWidth - f.clientWidth)).toBe(0);
  await expect(page).toHaveURL(/#\/traces\?/);
});

test("a picked trace fills two thirds of the results, and can be resized", async ({ page }) => {
  await page.setViewportSize({ width: 1910, height: 1062 });
  await page.goto("/#/traces?range=30m&env=prod");
  await page.locator(rows).first().click();
  const share = async () => (await page.locator(".fs-panel").boundingBox())!.width / (await page.locator(".list").boundingBox())!.width;
  await expect.poll(share).toBeCloseTo(2 / 3, 2);
  await page.setViewportSize({ width: 1500, height: 900 });
  await expect.poll(share).toBeCloseTo(2 / 3, 2);
  const before = await share();
  await page.getByRole("separator", { name: "Resize details panel" }).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(share).toBeLessThan(before - 0.05);
});

test("a link to a span or log that is no longer in the list still opens it", async ({ page }) => {
  await page.goto("/#/traces?range=5m&env=staging&sel=2026-03-10T11%3A59%3A00.310Z~s5");
  await expect(page.locator(".fs-panel")).toContainText("POST api.cardpay.example/v1/authorizations");
  await page.goto("/#/logs?range=5m&env=prod&sel=2026-03-10T11%3A40%3A10.000Z~s5");
  await expect(page.locator(".fs-panel")).toContainText("message 59");
  await page.goto("/#/traces?range=5m&sel=2026-01-01T00%3A00%3A00Z~gone");
  await expect(page.getByText("The selected span is no longer stored.")).toBeVisible();
  await expect(page.locator(".fs-panel")).toHaveCount(0);
});
