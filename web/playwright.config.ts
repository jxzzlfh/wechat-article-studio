import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: "http://127.0.0.1:4199", trace: "retain-on-failure", channel: "chrome" },
  webServer: {
    command: "npm run build && npm run preview -- --host 127.0.0.1 --port 4199",
    port: 4199,
    reuseExistingServer: false
  }
});
