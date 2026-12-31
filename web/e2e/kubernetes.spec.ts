import { expect, param, test } from "./fake-api";

const ID = "7d9f8b6c5d-x2k4p";

test("pods are listed with problems first, and one filter picks the resource", async ({ page }) => {
  await page.goto("/#/kubernetes");
  const rows = page.locator(".kube tbody tr");
  const filters = page.getByRole("complementary", { name: "Filters" });
  await expect(rows).toHaveText([/payment.*Restarting.*0\/1.*3 new · 7.*245 MiB 96%/, /reports.*Pending/, /checkout/, /coredns/]);
  await expect(page.locator(".toolbar")).toContainText(/1 critical.*1 warning/);
  await filters.getByRole("checkbox", { name: /^kube-system/ }).click();
  await expect(rows).toHaveText([/coredns/]);
  await filters.getByRole("checkbox", { name: /^Deployments/ }).click();
  await expect(rows).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(rows).toHaveText([/payment.*Unavailable/, /checkout.*Available/]);
  await filters.getByRole("checkbox", { name: /^Nodes/ }).click();
  await expect(rows).toHaveText([/node-a/, /node-b/]);
  await expect(filters.getByText("namespace", { exact: true })).toHaveCount(0);
});

test("the search finds a pod by its service", async ({ page }) => {
  await page.goto("/#/kubernetes");
  await expect(page.locator(".kube tbody tr")).toHaveCount(4);
  await page.keyboard.press("/");
  await page.keyboard.type("payment shop");
  await expect(page.locator(".kube tbody tr")).toHaveText([/payment/]);
  expect(param(page, "q")).toBe("payment shop");
});

test("a pod leads to its logs, traces, service and node", async ({ page }) => {
  await page.goto("/#/kubernetes?env=staging");
  await page.locator(".kube tbody tr").first().click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("heading", { name: `payment-${ID}` })).toBeVisible();
  for (const [name, path] of [["Logs", "logs"], ["Traces", "traces"]] as const) {
    const link = panel.getByRole("link", { name, exact: true });
    await expect(link).toHaveAttribute("href", new RegExp(`^#/${path}\\?f=namespace%3Dshop&f=pod%3Dpayment-${ID}$`));
  }
  await expect(panel.getByRole("link", { name: "payment", exact: true }).last()).toHaveAttribute("href", "#/services/payment?env=prod");
  await panel.getByRole("link", { name: "node-b" }).click();
  await expect(panel.getByRole("heading", { name: "node-b" })).toBeVisible();
  await panel.getByRole("link", { name: `payment-${ID}` }).click();
  await expect(panel.getByRole("heading", { name: `payment-${ID}` })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});

test("a service lists the pods it ran on", async ({ page }) => {
  await page.goto("/#/services/payment?env=prod");
  await page.getByRole("link", { name: `payment-${ID}` }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: `payment-${ID}` })).toBeVisible();
});

test("without Kubernetes metrics the page says how to send them", async ({ page }) => {
  await page.route("**/api/kubernetes?*", (route) => route.fulfill({ json: { found: false, resources: [], warnings: [] } }));
  await page.goto("/#/kubernetes");
  await expect(page.getByRole("heading", { name: "No Kubernetes metrics in this time range" })).toBeVisible();
  await expect(page.locator(".code")).toContainText("k8s_cluster");
});
