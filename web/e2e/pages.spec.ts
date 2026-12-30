import AxeBuilder from "@axe-core/playwright";
import { drag, expect, param, services, test } from "./fake-api";

test("services list problems first, per environment", async ({ page }) => {
  await page.goto("/#/services");
  const rows = page.locator(".services tbody tr");
  await expect(rows).toHaveCount(13);
  await expect(rows.first()).toContainText("payment");
  await expect(rows.first().locator(".bad")).toContainText("12%");
  await expect(rows.nth(1)).toContainText("checkout");
  await expect(rows.nth(1).locator(".warned")).toContainText("7%");
  await expect(page.locator(".toolbar")).toContainText(/1 critical.*2 warning/);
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

test("the service with the highest error rate is explained on top", async ({ page }) => {
  await page.goto("/#/services");
  const top = page.getByRole("region", { name: /payment requests fail/ });
  await expect(top).toContainText("12% of payment requests fail in prod");
  await expect(top).toContainText("Above 5% since 12:51. It is below that now.");
  await expect(top).toContainText("7% of calls to api.cardpay.example fail.");
  await expect(top).toContainText("Also failing: checkout 7%, which depends on payment.");
  await expect(top.getByRole("link", { name: "See failing traces" })).toHaveAttribute("href", /(?=.*env=prod)(?=.*service%3Dpayment)(?=.*status%3Derror)/);
  await page.goto("/#/services?env=staging");
  await expect(page.locator(".services tbody tr")).toHaveCount(4);
  await expect(page.locator(".attention")).toHaveCount(0);
  await page.goto("/#/services?show=logs");
  await expect(page.locator(".sources tbody tr").first()).toBeVisible();
  await expect(page.locator(".attention")).toHaveCount(0);
});

test("when a whole call chain fails, the service furthest down is explained", async ({ page }) => {
  const failing = ["storefront", "checkout", "payment"];
  await page.route("**/api/services?*", (route) =>
    route.fulfill({ json: { warnings: [], services: services(new URLSearchParams("env=prod")).map((s) => (failing.includes(s.name) ? { ...s, errorRatio: 0.084 } : s)) } }),
  );
  await page.goto("/#/services");
  const top = page.getByRole("region", { name: /payment requests fail/ });
  await expect(top).toContainText("8.4% of payment requests fail in prod");
  await expect(top).toContainText("7% of calls to api.cardpay.example fail.");
  await expect(top).toContainText("Also failing: checkout 8.4%, storefront 8.4%, which depend on payment.");
});

test("sources that only send logs are listed apart, by namespace", async ({ page }) => {
  await page.goto("/#/services");
  await expect(page.locator(".services tbody tr")).toHaveCount(13);
  await expect(page.locator(".services .dot")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /Services/ })).toContainText("9");
  const tab = page.getByRole("tab", { name: /Only logs/ });
  await expect(tab).toContainText("2");
  await tab.click();
  expect(param(page, "show")).toBe("logs");
  const rows = page.locator(".sources tbody tr");
  await expect(rows).toHaveText([/kustomize-controller.*flux-system/, /coredns.*kube-system/]);
  await expect(page.locator(".sources .dot")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Search services" }).fill("kube-system");
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole("link", { name: "View logs of coredns" })).toHaveAttribute("href", /#\/logs\?.*service%3Dcoredns/);
  await page.reload();
  await expect(page.getByRole("tab", { name: /Only logs/ })).toHaveAttribute("aria-selected", "true");
});

test("the filters on the left add key:value terms to the search", async ({ page }) => {
  await page.goto("/#/services");
  const search = page.getByRole("combobox", { name: "Search services" });
  const rows = page.locator(".services tbody tr");
  const filters = page.getByRole("complementary", { name: "Filters" });
  const box = (shown: string) => page.getByRole("button", { name: `${shown} filter`, exact: true });
  await expect(rows).toHaveCount(13);
  // The search fills the column next to the filters, above the tabs.
  const [bar, list, results, tabs] = await Promise.all([page.locator(".results .search .fs-input"), filters, page.locator(".results"), page.getByRole("tablist")].map((l) => l.boundingBox()));
  expect(bar!.x).toBeGreaterThan(list!.x + list!.width);
  expect(Math.abs(bar!.width - results!.width)).toBeLessThan(2);
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(tabs!.y);

  // A click on a value adds its term as a box. The environment is the one chosen for every page.
  await filters.getByRole("checkbox", { name: /^staging/ }).click();
  await expect(box("env:staging")).toBeVisible();
  await expect(search).toHaveValue("");
  expect(param(page, "env")).toBe("staging");
  await expect(page.getByRole("combobox", { name: /environment/i })).toContainText("staging");
  await expect(rows).toHaveCount(4);
  await filters.getByRole("checkbox", { name: /^prod/ }).click();
  await expect(box("env:prod")).toBeVisible();
  await filters.getByRole("checkbox", { name: /^Warning/ }).click();
  await expect(rows).toHaveText([/checkout/, /api\.cardpay\.example/]);
  await filters.getByRole("checkbox", { name: /^Warning/ }).click();
  await filters.getByRole("checkbox", { name: /^Critical/ }).click();
  await expect(rows).toHaveText([/payment/]);
  await page.getByRole("button", { name: "Remove filter: health is critical" }).click();
  await expect(rows).toHaveCount(9);

  // Typing suggests keys, then values with their counts.
  await search.pressSequentially("hea");
  await expect(page.getByRole("option").first()).toContainText("health:");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(search).toHaveValue("health:");
  await expect(page.getByRole("option", { name: /unknown/ })).toContainText("1");
  await search.press("ArrowDown");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(violations.map((v) => `${colorScheme} ${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(" | ")}`)).toEqual([]);
  }
  await page.getByRole("option", { name: /unknown/ }).click();
  await expect(box("health:unknown")).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(rows).toHaveText([/notifications/]);
  await expect(page.getByRole("tab", { name: /Only logs/ })).toContainText("2");

  // A typo is marked, and Backspace brings the last box back to be fixed.
  await search.pressSequentially("health:eror ");
  await expect(page.locator(".fs-chip.is-unknown")).toHaveCount(1);
  await box("health:eror").click();
  await expect(box("NOT health:eror")).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(violations.map((v) => `${colorScheme} ${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(" | ")}`)).toEqual([]);
  }
  await search.press("Backspace");
  await expect(search).toHaveValue("-health:eror");
  await search.fill("");
  await search.pressSequentially("oops:x ");
  await expect(page.getByText("Unknown key oops.")).toBeVisible();
  await expect(search).toHaveValue("oops:x ");

  await page.reload();
  await expect(box("env:prod")).toBeVisible();
  await expect(box("health:unknown")).toBeVisible();

  // Fast typing keeps every box.
  await search.fill("");
  await search.pressSequentially("namespace:po");
  await search.press("Escape");
  await search.press("Enter");
  await search.pressSequentially("signal:logs ");
  await expect(box("namespace:po")).toBeVisible();
  await expect(box("signal:logs")).toBeVisible();
  await expect(box("health:unknown")).toBeVisible();
});

test("services can be filtered by attributes, those from the configuration included", async ({ page }) => {
  await page.goto("/#/services");
  const search = page.getByRole("combobox", { name: "Search services" });
  const rows = page.locator(".services tbody tr");
  const filters = page.getByRole("complementary", { name: "Filters" });
  const box = (shown: string) => page.getByRole("button", { name: `${shown} filter`, exact: true });
  await expect(rows).toHaveCount(13);
  for (const title of ["service-namespace", "language", "team"]) await expect(filters.getByRole("button", { name: title, exact: true })).toBeVisible();
  // Nothing has a region, so it would only take up space.
  await expect(filters.getByRole("button", { name: "region", exact: true })).toHaveCount(0);

  await filters.getByRole("checkbox", { name: /^java/ }).click();
  await expect(box("language:java")).toBeVisible();
  await expect(rows).toHaveText([/payment.*prod/, /payment.*staging/]);
  await page.getByRole("button", { name: "Remove filter: language is java" }).click();
  await expect(rows).toHaveCount(13);

  // A value with a space stays one term, from a click, when typed and after a reload.
  await filters.getByRole("checkbox", { name: /^Money team/ }).click();
  await expect(rows).toHaveCount(2);
  await page.reload();
  await expect(box("team:Money team")).toBeVisible();
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: "Remove filter: team is Money team" }).click();
  await search.pressSequentially('team:"Money team" ');
  await expect(box("team:Money team")).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(rows).toHaveCount(2);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(violations.map((v) => `${colorScheme} ${v.id}`)).toEqual([]);
  }

  // Sources with only logs have none of these.
  await page.goto("/#/services?show=logs");
  await expect(filters.getByRole("button", { name: "namespace", exact: true })).toBeVisible();
  await expect(filters.getByRole("button", { name: "language", exact: true })).toHaveCount(0);
});

test("a time selected in a service chart leads to its traces and logs", async ({ page }) => {
  await page.goto("/#/services/payment?env=prod");
  await expect(page.getByText("7% of calls to api.cardpay.example fail")).toBeVisible();
  await drag(page, ".charts .fs-chart-svg", 0.5, 0.8);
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
  await expect(map.locator("a", { hasText: "payment" }).locator("rect").first()).toHaveClass("bad");
  await expect(map.locator("a", { hasText: "checkout" }).locator("rect").first()).toHaveClass("warned");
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

test("times can be shown in UTC, on every page", async ({ page }) => {
  // The tests run in Copenhagen, one hour ahead of UTC in December.
  await page.goto("/#/logs?range=30m");
  const label = page.locator(".time-text");
  await expect(label).toHaveText(/CET$/);
  const firstTime = page.locator(".list tbody tr").first().locator("td").first();
  const local = await firstTime.innerText();
  await page.getByRole("button", { name: "Time range" }).click();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(violations.map((v) => `${colorScheme} ${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(" | ")}`)).toEqual([]);
  }
  await page.getByRole("radio", { name: "UTC" }).click();
  await expect(label).toHaveText(/UTC$/);
  expect(param(page, "tz")).toBe("utc");
  const utc = await page.locator(".list tbody tr").first().locator("td").first().innerText();
  expect(Number(local.slice(0, 2)) - Number(utc.slice(0, 2))).toBe(1);
  // It follows to other pages, and is remembered without the URL.
  await page.getByRole("navigation", { name: "Main" }).getByTitle("Services").click();
  expect(param(page, "tz")).toBe("utc");
  await page.goto("/#/services");
  await expect(label).toHaveText(/UTC$/);
  await page.getByRole("button", { name: "Time range" }).click();
  await page.getByRole("radio", { name: /Local/ }).click();
  await expect(label).toHaveText(/CET$/);
  expect(param(page, "tz")).toBe("");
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

test("databases, queues and external APIs are listed, and can be filtered by type", async ({ page }) => {
  await page.route("**/api/services?*", (route) =>
    route.fulfill({ json: { warnings: [], services: services(new URL(route.request().url()).searchParams).map((s) => (s.type === "external" ? { ...s, errorRatio: 0.3 } : s)) } }),
  );
  await page.goto("/#/services");
  const rows = page.locator(".services tbody tr");
  const filters = page.getByRole("complementary", { name: "Filters" });
  const box = (shown: string) => page.getByRole("button", { name: `${shown} filter`, exact: true });
  await expect(rows).toHaveCount(13);
  await expect(rows.first()).toContainText(/api\.cardpay\.example.*External API/);
  await expect(page.getByRole("region", { name: /requests fail/ })).toContainText("12% of payment requests fail in prod");
  for (const name of [/^Service\b.*9/, /^Database.*1/, /^Queue.*1/, /^External API.*1/, /^Unknown host.*1/]) await expect(filters.getByRole("checkbox", { name })).toBeVisible();

  const [list, hint] = await Promise.all([page.locator(".typed"), page.locator("p.hint")].map((l) => l.boundingBox()));
  expect(hint!.y).toBeGreaterThanOrEqual(list!.y + list!.height);
  expect(await rows.locator("td").evaluateAll((cells) => cells.filter((c) => c.scrollWidth > c.clientWidth).map((c) => c.textContent))).toEqual([]);

  await filters.getByRole("checkbox", { name: /^Database/ }).click();
  await expect(box("type:database")).toBeVisible();
  await expect(rows).toHaveText([/postgresql-main.*Database · postgresql.*prod/]);
  await filters.getByRole("checkbox", { name: /^Queue/ }).click();
  await expect(rows).toHaveText([/payment\.failed.*Queue · kafka/, /postgresql-main/]);
  await page.reload();
  await expect(rows).toHaveCount(2);
  await rows.first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Traces");
  expect(param(page, "f")).toBe("span_attr:messaging.destination.name=payment.failed");
  expect(param(page, "env")).toBe("prod");

  await page.goto("/#/services");
  await page.getByRole("combobox", { name: "Search services" }).pressSequentially("type:service ");
  await expect(rows).toHaveCount(9);
  await expect(page.getByRole("tab", { name: /Only logs/ })).toContainText("2");
});
