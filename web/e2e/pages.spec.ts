import { drag, expect, param, test } from "./fake-api";

test("services list problems first, per environment", async ({ page }) => {
  await page.goto("/#/services");
  const rows = page.locator(".services tbody tr");
  await expect(rows).toHaveCount(9);
  await expect(rows.first()).toContainText("payment");
  await expect(rows.first()).toContainText("9%");
  await page.getByRole("combobox", { name: /environment/i }).click();
  await page.getByRole("option", { name: "staging" }).click();
  await expect(rows).toHaveCount(4);
  await page.getByRole("combobox", { name: "Sort" }).click();
  await page.getByRole("option", { name: "Name" }).click();
  await expect(rows.first()).toContainText("checkout");
  await rows.first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("checkout");
  expect(param(page, "env")).toBe("staging");
});

test("sources that only send logs are listed apart, by namespace", async ({ page }) => {
  await page.goto("/#/services");
  await expect(page.locator(".services tbody tr")).toHaveCount(9);
  await expect(page.locator(".services .dot")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /Services/ })).toContainText("5");
  const tab = page.getByRole("tab", { name: /Only logs/ });
  await expect(tab).toContainText("2");
  await tab.click();
  expect(param(page, "show")).toBe("logs");
  const rows = page.locator(".sources tbody tr");
  await expect(rows).toHaveText([/kustomize-controller.*flux-system/, /coredns.*kube-system/]);
  await expect(page.locator(".sources .dot")).toHaveCount(0);
  await page.getByRole("textbox", { name: "Search services" }).fill("kube-system");
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole("link", { name: "View logs of coredns" })).toHaveAttribute("href", /#\/logs\?.*service%3Dcoredns/);
  await page.reload();
  await expect(page.getByRole("tab", { name: /Only logs/ })).toHaveAttribute("aria-selected", "true");
});

test("the filters on the left add key:value terms to the search", async ({ page }) => {
  await page.goto("/#/services");
  const search = page.getByRole("textbox", { name: "Search services" });
  const rows = page.locator(".services tbody tr");
  const filters = page.getByRole("complementary", { name: "Filters" });
  await expect(rows).toHaveCount(9);
  // The search fills the column next to the filters, above the tabs.
  const [box, list, results, tabs] = await Promise.all([page.locator(".results .search .fs-input"), filters, page.locator(".results"), page.getByRole("tablist")].map((l) => l.boundingBox()));
  expect(box!.x).toBeGreaterThan(list!.x + list!.width);
  expect(Math.abs(box!.width - results!.width)).toBeLessThan(2);
  expect(box!.y + box!.height).toBeLessThanOrEqual(tabs!.y);
  // The environment is the one chosen for every page.
  await filters.getByRole("checkbox", { name: /^staging/ }).click();
  await expect(search).toHaveValue("env:staging");
  expect(param(page, "env")).toBe("staging");
  await expect(page.getByRole("combobox", { name: /environment/i })).toContainText("staging");
  await expect(rows).toHaveCount(4);
  await filters.getByRole("checkbox", { name: /^prod/ }).click();
  await expect(search).toHaveValue("env:prod");
  await filters.getByRole("checkbox", { name: /Many errors/ }).click();
  await expect(search).toHaveValue("env:prod status:errors");
  await expect(rows).toHaveText([/payment/]);
  await search.fill("env:staging status:errors");
  await expect(rows).toHaveCount(0);
  await expect(page.getByText("No service matches the search.")).toBeVisible();
  await search.fill("env:prod status:no-metrics");
  await expect(rows).toHaveText([/notifications/]);
  await expect(page.getByRole("tab", { name: /Only logs/ })).toContainText("2");
  await filters.getByRole("checkbox", { name: /No request metrics/ }).click();
  await expect(search).toHaveValue("env:prod");
  await page.reload();
  await expect(search).toHaveValue("env:prod");
  await search.fill("oops:x");
  await expect(page.getByText("Unknown key oops.")).toBeVisible();
  await expect(rows).toHaveCount(9);
});

test("a time selected in a service chart leads to its traces and logs", async ({ page }) => {
  await page.goto("/#/services/payment?env=prod");
  await expect(page.getByText("7% of calls to api.cardpay.example fail")).toBeVisible();
  await drag(page, ".charts svg", 0.5, 0.8);
  const actions = page.getByRole("group", { name: "Selected time" });
  for (const name of ["View traces", "View logs"]) {
    await expect(actions.getByRole("link", { name })).toHaveAttribute("href", /(?=.*env=prod)(?=.*from=\d+)(?=.*to=\d+)(?=.*service%3Dpayment)/);
  }
  await actions.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(() => param(page, "from")).not.toBe("");
});

test("the service map leads to a service", async ({ page }) => {
  await page.goto("/#/map");
  const map = page.locator(".map");
  await expect(map.locator("a")).toHaveCount(4);
  // Colours go to instrumented services only. Counting coredns and kustomize-controller, payment would be grey.
  await expect(map.locator("a", { hasText: "payment" }).locator(".edge-color")).toHaveAttribute("style", /--chart-5\)/);
  await map.locator("a", { hasText: "payment" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("payment");
});

test("the metrics builder limits its query to the environment", async ({ page }) => {
  await page.goto("/#/metrics?env=prod");
  const query = page.locator(".query");
  await expect(query).toContainText('deployment_environment_name="prod"');
  await page.getByRole("combobox", { name: "Group by" }).click();
  await page.getByRole("option", { name: "service_name" }).click();
  await expect(page.locator(".metric-main tbody tr")).toHaveCount(4);
  await page.getByRole("combobox", { name: "Filter label" }).click();
  await page.getByRole("option", { name: "service_name" }).click();
  await page.getByRole("option", { name: "payment" }).click();
  await expect(query).toContainText('service_name="payment"');
  await page.getByRole("button", { name: "Edit as MetricsQL" }).click();
  await expect(page.getByText("not limited to the chosen environment")).toBeVisible();
});

test("the setup page shows the state of each database", async ({ page }) => {
  await page.route("**/api/names*", (r) => r.fulfill({ json: { services: [], instrumented: [], environments: [], notSet: false, warnings: [] } }));
  await page.route("**/api/services?*", (r) => r.fulfill({ json: { services: [], warnings: [] } }));
  await page.goto("/#/services");
  await expect(page.getByText("Waiting for the first data")).toBeVisible();
  await expect(page.locator(".connections li")).toHaveText([/VictoriaMetrics.*Connected/, /VictoriaLogs.*Not connected/, /VictoriaTraces.*Not set up/]);
  await page.getByRole("button", { name: "look at the last 7 days" }).click();
  await expect.poll(() => param(page, "range")).toBe("7d");
});

test("the chosen theme is kept", async ({ page }) => {
  await page.goto("/#/services");
  await page.getByRole("button", { name: "System theme" }).click();
  await page.getByRole("button", { name: "Light theme" }).click();
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
});
