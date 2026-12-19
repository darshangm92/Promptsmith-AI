import { defineConfig } from "@playwright/test";

// QA-01: exercise the same five flows at both panel widths and in both themes.
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  reporter: "list",
  use: { trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "light-300", use: { colorScheme: "light", viewport: { width: 300, height: 800 } } },
    { name: "dark-360", use: { colorScheme: "dark", viewport: { width: 360, height: 860 } } },
  ],
});
