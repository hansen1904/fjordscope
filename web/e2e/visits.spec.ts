import { expect, FAILED, param, test, VISIT } from "./fake-api";
import type { Visit, VisitRequest, VisitResponse } from "../src/api";

const rows = ".list tbody tr";
const panel = ".fs-panel";
const LIST = "/#/visits?range=30m";

test("visits can be searched, filtered and stepped through", async ({ page }) => {
  await page.goto(LIST);
  await expect(page.locator(rows)).toHaveCount(2);
  await expect(page.locator(rows).nth(1)).toContainText("2 failed");
  await page.getByLabel("Search visits").fill("dinghy");
  await expect(page.locator(rows)).toHaveCount(1);
  await page.getByLabel("Search visits").fill("nowhere");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByRole("button", { name: "Show filters" }).click();
  await page.getByRole("checkbox", { name: /checkout/ }).click();
  await expect(page.locator(rows)).toHaveCount(1);
  await expect.poll(() => param(page, "site")).toBe("checkout");
  await page.getByRole("checkbox", { name: /checkout/ }).click();
  await page.locator(rows).first().click();
  await expect(page.locator(panel)).toBeVisible();
  await page.keyboard.press("j");
  await expect.poll(() => param(page, "visit")).toBe(VISIT);
  await expect(page.locator(panel)).toContainText("3 pages on 2 sites in 1 min 21 s");
  await page.keyboard.press("Escape");
  await expect(page.locator(panel)).toHaveCount(0);
  await page.keyboard.press("/");
  await expect(page.getByLabel("Search visits")).toBeFocused();
});

test("a visit lists its pages in order, with the wait between them", async ({ page }) => {
  await page.goto(`${LIST}&visit=${VISIT}`);
  const list = page.locator(".visit-list");
  await expect(list.locator(".visit-path")).toHaveText(["/", "/boats/<b>dinghy", "/pay"]);
  await expect(list.locator(".visit-gap")).toHaveText(["1 min later", "20 s later, on another site"]);
  await expect(list.locator(".visit-files")).toHaveText(/2 files\s+1 failed/);
  await expect(page.locator(panel)).toContainText("on screen for 42 s");
  await expect(list.locator(".visit-view > p")).toHaveText(["On screen for 42 s · main content after 310 ms · fully loaded after 1.2 s"]);
  await expect(list.getByRole("list", { name: "Clicks" }).getByRole("listitem")).toHaveText([/Clicked <i>Menu<\/i>/, /Clicked Dinghies \/boats\/dinghy/]);
  await page.getByRole("checkbox", { name: "Show 2 files" }).click();
  await expect(list.locator(".visit-row")).toHaveCount(5);
  await page.getByRole("button", { name: "Page 3, /pay" }).click();
  await expect(list).toContainText("Error started in payment");
  await expect(list.getByRole("treeitem").first()).toContainText("POST /orders");
  await expect.poll(() => param(page, "request")).toBe(FAILED);
});

test("a visit can be seen as one trace, with a row for each page", async ({ page }) => {
  await page.goto(`${LIST}&visit=${VISIT}&request=${FAILED}`);
  await page.getByRole("button", { name: "See in the whole visit" }).click();
  const items = page.getByRole("treeitem");
  await expect(items).toHaveCount(3);
  await expect(items.locator(".wf-op")).toHaveText(["1. /", "2. /boats/<b>dinghy", "3. /pay"]);
  await expect(items.locator(".wf-wait")).toHaveText(["1 min", "20 s"]);
  await expect(items.nth(0).locator(".wf-num")).toHaveText([/60 ms/, "20 ms", "3× slower"]);
  await expect(items.nth(2)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Not every trace of this visit could be shown.")).toBeVisible();
  await items.first().getByRole("button", { name: "Unfold" }).click();
  await expect(items).toHaveCount(6);
  await page.getByRole("radio", { name: "Pages in order" }).click();
  await expect(page.locator(".visit-list")).toBeVisible();
});

test("a trace links to its visit and back", async ({ page }) => {
  await page.goto(`/#/trace/${FAILED}`);
  await expect(page.locator(".visit-link")).toContainText("Page 3 of 3 in a visit");
  await page.getByRole("link", { name: "Show the whole visit" }).click();
  await expect(page.locator(".visit-row[aria-expanded=true]")).toContainText("/pay");
  await page.getByRole("link", { name: /Open in Traces/ }).click();
  await expect(page.locator(".whole-trace .visit-link")).toContainText("Page 3 of 3 in a visit");
  await page.goto(`/#/trace/${"1".repeat(32)}`);
  await expect(page.locator(".trace-summary")).toBeVisible();
  await expect(page.locator(".visit-link")).toHaveCount(0);
});

test("the page says what is needed when there are no visits, or a visit is gone", async ({ page }) => {
  await page.goto("/#/visits?env=staging");
  await expect(page.getByText("No visits in this time range.")).toBeVisible();
  await expect(page.locator(".visit-help")).toContainText("session.id");
  await page.goto(`${LIST}&visit=gone`);
  await expect(page.locator(panel)).toContainText("no requests of this visit are stored");
});

test("circles of pages opened close together don't cover each other", async ({ page }) => {
  const start = Date.parse("2026-03-10T11:50:00Z");
  const requests = [0, 100, 3000, 3100, 60_000].map((ms, i): VisitRequest => ({
    time: new Date(start + ms).toISOString(), traceId: `${i}`.repeat(32), spanId: "a", name: "GET /", service: "storefront", host: "storefront.example.com", method: "GET", path: `/${i}`, status: 200, durationUs: 2000, error: false, page: true,
  }));
  const visit: Visit = { id: "close", start: requests[0]!.time, end: requests.at(-1)!.time, environment: "prod", requests: 5, failed: 0, error: false, services: ["storefront"], pages: requests.map((r) => r.host + r.path) };
  await page.route("**/api/visits/close?*", (route) => route.fulfill({ json: { visit, requests, truncated: false } satisfies VisitResponse }));
  await page.goto(`${LIST}&visit=close`);
  const circles = page.locator(".visit-track button");
  await expect(circles).toHaveCount(5);
  await expect.poll(async () => {
    const boxes = await circles.evaluateAll((all) => all.map((b) => b.getBoundingClientRect()).map((b) => [b.left, b.right]));
    return boxes.every((b, i) => !i || b[0]! >= boxes[i - 1]![1]!);
  }).toBe(true);
});
