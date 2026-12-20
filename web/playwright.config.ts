import { defineConfig, devices } from "@playwright/test";

const url = "http://127.0.0.1:4173";
const ci = Boolean(process.env.CI);

// The tests run against the built UI, with a fake API (e2e/fake-api.ts), so
// they need neither Docker nor the Go server.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: ci,
  // A test that only passes the second time is reported as flaky.
  retries: ci ? 1 : 0,
  reporter: ci ? [["github"], ["list"], ["html", { open: "never" }]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: url,
    viewport: { width: 1440, height: 900 },
    locale: "en-GB",
    timezoneId: "Europe/Copenhagen",
    permissions: ["clipboard-read", "clipboard-write"],
    // Animations would make colours and positions depend on timing.
    contextOptions: { reducedMotion: "reduce" },
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run build && npx vite preview --host 127.0.0.1 --port 4173 --strictPort",
    url,
    reuseExistingServer: false,
  },
});
