import { readFile } from "node:fs/promises";
import { test, expect } from "./fixture.mjs";
import { draftingExamples } from "../tests/fixtures/drafting.mjs";
import { LYRA_V3 } from "../background/prompts/lyra.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const rough = (page) => page.getByRole("textbox", { name: "Your rough prompt" });
const result = (page) => page.getByRole("region", { name: "Optimized prompt" });

// QA-01: use the panel's real job port and worker for every pass.
async function forge(page, text) {
  await rough(page).fill(text);
  await button(page, "Forge prompt").click();
}

async function fitsPanel(page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

async function checkCopy(page, expected) {
  await button(page, "Copy").click();
  await expect(page.getByText("Copied to your clipboard.", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
}

test("QA-01 HLT-05 template to Forge to Result keeps drafting hints neutral", async ({ page, mock }) => {
  const panel = page.getByRole("tabpanel", { name: "Forge" });
  for (const text of draftingExamples) {
    await rough(page).fill(text);
    await expect(panel.getByRole("heading", { name: /^\d of 9 details found$/ })).toBeVisible();
    await expect(panel).not.toContainText(/\b(Strong|Precision|Weak|Vague|Needs work|Decent)\b/i);
  }
  await button(page, "Unit tests").click();
  await expect(rough(page)).toHaveValue(/Write unit tests for this function/);
  const template = await rough(page).inputValue();
  await expect(page.getByText("2 to fill", { exact: true })).toBeVisible();
  await expect(panel).not.toContainText("Template: fill the brackets");
  const chips = await panel.getByRole("group", { name: /CO-STAR signals/ }).boundingBox();
  const firstTip = await panel.getByRole("listitem").filter({ has: button(page, "Select the first placeholder") }).boundingBox();
  expect(firstTip.y - chips.y - chips.height).toBeGreaterThanOrEqual(8);
  await fitsPanel(page);
  // A fenced reply exercises the same parser used on imperfect provider output.
  // CHK-01: exercise the full voice block in the rendered Checks card.
  const voice = LYRA_V3.match(/Voice and authenticity rules:[\s\S]*?(?=Scale this block:)/)[0].trim();
  const prompt = "Write unit tests for the supplied function. Cover errors and boundary cases.\n" + voice;
  mock.replies.push('```json\n' + JSON.stringify({ optimizedPrompt: prompt, scorecard: ["Zero invented facts"] }) + '\n```');
  await button(page, "Forge prompt").click();
  await button(page, "Forge anyway").click();
  await expect(result(page)).toHaveText(prompt);
  expect(mock.calls).toHaveLength(1);
  expect(mock.calls[0]).toContain(`<<<\n${template}\n>>>`);
  await expect(page.getByText("Forged!", { exact: true })).toBeVisible();
  await expect(page.getByText("No issues found by 4 local checks")).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: "Result" })).not.toContainText(/health|scorecard|\/100/i);
  await fitsPanel(page);
});

test("QA-01 CHK-01 questions to answers includes both answers and identifies dropped sources", async ({ page, mock }) => {
  mock.replies.push({
    status: "needs_input", mode: "DETAIL", questions: [
      { question: "Who will maintain these tests?", suggestions: ["Junior QA engineers", "Senior SDETs"] },
      { question: "Do you want page objects?" },
    ],
  }, {
    status: "optimized", mode: "DETAIL", requestType: "Technical",
    optimizedPrompt: "Write login tests for junior QA engineers. Use Node 18. MUST cover invalid passwords.",
    assumptions: ["Assume Node 18."], scorecard: [{ criterion: "Zero invented facts", result: "PASS" }],
  });
  await forge(page, "Write login tests for login.spec.ts");
  await expect(page.getByText("Who will maintain these tests?")).toBeVisible();
  await button(page, "Junior QA engineers").click();
  await page.getByRole("textbox", { name: "Answer to question 2" }).fill("Use LoginPage");
  await button(page, "Continue forging").click();
  await expect(result(page)).toContainText("Write login tests for junior QA engineers.");
  expect(mock.calls).toHaveLength(2);
  expect(mock.calls[1]).toContain("ANSWERS TO YOUR QUESTIONS");
  expect(mock.calls[1]).toContain("A: Junior QA engineers");
  expect(mock.calls[1]).toContain("A: Use LoginPage");
  await expect(page.getByText("Lyra's default")).toBeVisible();
  const dropped = page.getByRole("listitem").filter({ hasText: "from your answer 2" });
  await expect(dropped).toContainText("LoginPage");
  await expect(dropped.getByRole("button")).toHaveCount(0);
  for (const [where, text] of [["original", "login.spec.ts"], ["prompt", "Node 18"], ["prompt", "MUST"]]) {
    await button(page, `Show in ${where}: ${text}`).press("Enter");
    await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toBe(text);
    await expect(page.getByRole("switch", { name: "Show my original" })).toBeChecked({ checked: where === "original" });
  }
  await fitsPanel(page);
});

test("QA-01 CHK-01 fill a mixed-case placeholder and copy the applied prompt", async ({ page, mock }) => {
  mock.replies.push({ optimizedPrompt: "Test login at [App URL].", placeholders: ["[App URL]"] });
  await forge(page, "Test login");
  await button(page, "Show in prompt: [App URL]").click();
  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toBe("[App URL]");
  await page.getByRole("textbox", { name: "[App URL]" }).fill("https://shop.test/login");
  await button(page, "Apply to prompt").click();
  const expected = "Test login at https://shop.test/login.";
  await expect(result(page)).toHaveText(expected);
  await expect(page.getByText("No issues found by 4 local checks")).toBeVisible();
  await checkCopy(page, expected);
});

test("QA-01 CHK-01 refine creates a second saved entry with its parent and filled facts", async ({ page, mock }) => {
  mock.replies.push(
    { optimizedPrompt: "Write tests for [FILE].", scorecard: ["Exercise failure"] },
    { optimizedPrompt: "Test cart.ts, including 2 failure cases." },
  );
  await forge(page, "Test the cart");
  await page.getByRole("textbox", { name: "[FILE]" }).fill("cart.ts");
  await button(page, "Apply to prompt").click();
  await expect(result(page)).toHaveText("Write tests for cart.ts.");
  await page.getByRole("textbox", { name: "Refinement" }).fill("Add 2 failure cases");
  await button(page, "Refine").click();
  await expect(result(page)).toHaveText("Test cart.ts, including 2 failure cases.");
  expect(mock.calls[1]).toContain("Refinement requested: Add 2 failure cases");
  expect(mock.calls[1]).toContain("<<<\nWrite tests for cart.ts.\n>>>");
  await expect(page.getByText("No issues found by 4 local checks")).toBeVisible();
  const { psHistory } = await page.evaluate(() => chrome.storage.local.get("psHistory"));
  expect(psHistory).toHaveLength(2);
  expect(psHistory[0].parentId).toBe(psHistory[1].id);
  expect(psHistory[0].checkContext.records[0].filled).toEqual({ "[FILE]": "cart.ts" });
});

// QA-01: a stored 1.1 record, deliberately independent of the current normalizer.
const legacy = {
  id: "v11", createdAt: 1796515200000, parentId: null, pass: "answers", starred: false,
  input: {
    roughPrompt: "Write checkout tests", targetAI: "Claude", mode: "DETAIL", requestType: "Technical",
    extra: "Node 20", answers: [{ question: "Retries?", answer: "2" }], refinement: "",
  },
  result: {
    status: "optimized", mode: "DETAIL", requestType: "Technical",
    optimizedPrompt: "Test [FLOW] on Node 20 with 2 retries.", placeholders: ["[FLOW]"],
    slots: [{ slot: "Tone", status: "filled", value: "Direct" }],
    scorecard: [{ criterion: "Cover checkout", result: "PASS" }],
  },
  filled: { "[FLOW]": "checkout" },
  scores: { before: { score: 13, label: "Vague" }, after: { score: 94, label: "Precision" } },
  meta: { provider: "ollama", model: "llama3.2", durationMs: 2400, warnings: [] },
};

test.describe("1.1 Library", () => {
  test.use({ history: [legacy] });
  test("QA-01 HLT-05 CHK-01 open, copy and refine an old entry without its retired grades", async ({ page, mock }) => {
    await page.getByRole("tab", { name: "Library" }).click();
    const tile = page.getByRole("button", { name: /Open: Write checkout tests.*Claude/ });
    await expect(tile).toBeVisible();
    await expect(tile).toContainText("Claude");
    expect((await tile.innerText()).match(/Claude/g)).toHaveLength(1);
    await expect(tile).not.toContainText("94");
    await fitsPanel(page);
    const download = page.waitForEvent("download");
    await button(page, "Export Markdown").click();
    const md = await readFile(await (await download).path(), "utf8");
    expect(md).toContain("Claude · DETAIL");
    expect(md).not.toMatch(/health|94|precision/i);
    await tile.click();
    const expected = "Test checkout on Node 20 with 2 retries.";
    await expect(result(page)).toHaveText(expected);
    await expect(page.getByText("No issues found by 4 local checks")).toBeVisible();
    await expect(page.getByRole("tabpanel", { name: "Result" })).not.toContainText(/scorecard|health|94|precision/i);
    await checkCopy(page, expected);
    mock.replies.push({ optimizedPrompt: "On Node 20 test checkout with 2 retries. See trace.log." });
    await button(page, "Make it shorter").click();
    await expect(result(page)).toContainText("See trace.log.");
    expect(mock.calls[0]).toContain(expected);
    expect(mock.calls[0]).toContain("Cover checkout");
    await expect(page.getByText("Not from you")).toHaveCount(1);
    await button(page, "Show in prompt: trace.log").click();
    await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toBe("trace.log");
  });
});
