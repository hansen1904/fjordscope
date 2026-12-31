import AxeBuilder from "@axe-core/playwright";
import { expect, FAILED, test, VISIT } from "./fake-api";

const PAGES = {
  services: ["/#/services", ".services tbody tr"],
  service: ["/#/services/payment?env=prod", ".charts .fs-chart-svg"],
  map: ["/#/map", ".map a"],
  kubernetes: ["/#/kubernetes", ".kube tbody tr"],
  "a pod": ["/#/kubernetes?sel=pod~~shop~payment-7d9f8b6c5d-x2k4p", ".kube-charts .fs-chart-svg"],
  "a node": ["/#/kubernetes?kind=node&sel=node~~~node-a", ".kube-pods tbody tr"],
  metrics: ["/#/metrics?env=prod&by=service_name", ".metric-main tbody tr"],
  logs: ["/#/logs?range=30m", ".list tbody tr"],
  traces: ["/#/traces?range=30m", ".list tbody tr"],
  "a picked span": ["/#/traces?range=30m&env=prod&sel=2026-03-10T11%3A59%3A00.310Z~s5", ".whole-trace [aria-selected=true]"],
  visits: ["/#/visits?range=30m", ".list tbody tr"],
  "a visit": [`/#/visits?range=30m&visit=${VISIT}&request=${FAILED}`, ".visit-trace [role=treeitem]"],
  "a visit as one trace": [`/#/visits?range=30m&visit=${VISIT}&view=trace`, ".visit-whole [role=treeitem]"],
  "flame graph": [`/#/trace/${FAILED}?view=flame`, ".trace-summary"],
  waterfall: [`/#/trace/${FAILED}`, ".trace-summary"],
} as const;

for (const [name, [url, ready]] of Object.entries(PAGES)) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`${name} has no accessibility problems in ${colorScheme} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto(url);
      await expect(page.locator(ready).first()).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join(" | ")}`)).toEqual([]);
    });
  }
  test(`${name} fits a small screen`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(url);
    await expect(page.locator(ready).first()).toBeAttached();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.getByRole("navigation", { name: "Main" }).getByTitle("Logs")).toBeVisible();
  });
}
