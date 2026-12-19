import { fileURLToPath } from "node:url";
import { chromium, expect, test as base } from "@playwright/test";

const root = fileURLToPath(new URL("../", import.meta.url)).slice(0, -1);

// QA-01: an in-process OpenAI-compatible mock. Block all other HTTP traffic,
// even if a test runs out of replies. No provider key or listening port.
async function mockProvider(context, mock) {
  await context.setOffline(true);
  await context.route(/^https?:\/\//, async (route) => {
    const request = route.request();
    if (request.url() !== "http://localhost:11434/v1/chat/completions" ||
        request.method() !== "POST" || !mock.replies.length) {
      mock.unexpected.push(request.url());
      return route.abort();
    }
    const { messages } = request.postDataJSON();
    mock.calls.push(messages.at(-1).content);
    const reply = mock.replies.shift();
    const content = typeof reply === "string" ? reply : JSON.stringify(reply);
    await route.fulfill({ json: {
      choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 300, completion_tokens: 120 },
    } });
  });
}

// QA-01: an empty user data path gives each test a disposable Chromium profile.
export const test = base.extend({
  history: [[], { option: true }],
  mock: async ({}, use) => {
    const mock = { calls: [], replies: [], unexpected: [] };
    await use(mock);
    expect(mock.unexpected).toEqual([]);
    expect(mock.replies).toHaveLength(0);
  },
  context: async ({ mock, viewport, colorScheme, history }, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium", headless: true, viewport, colorScheme,
      args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
      permissions: ["clipboard-read", "clipboard-write"],
    });
    try {
      await mockProvider(context, mock);
      const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
      await worker.evaluate((entries) => chrome.storage.local.set({
        psSettings: { provider: "ollama" }, psHistory: entries,
      }), history);
      await use(context);
    } finally {
      await context.close();
    }
  },
  page: async ({ context, colorScheme }, use) => {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
    const id = new URL(context.serviceWorkers()[0].url()).host;
    await page.goto(`chrome-extension://${id}/sidepanel/sidepanel.html`);
    await expect(page.getByRole("button", { name: "Unit tests" })).toBeVisible();
    await expect(page.getByRole("button", { name: `Switch to ${colorScheme === "dark" ? "light" : "dark"} theme` })).toBeVisible();
    await use(page);
    expect(errors).toEqual([]);
  },
});
export { expect };
