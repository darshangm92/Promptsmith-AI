// HLT-02 fixture: one realistic, representative value for every placeholder in the built-in templates.
// These are what a user would plausibly type or paste. They are not tuned to hit analyzer keywords:
// pasted material (stories, code, logs, notes) is short but real, the way it arrives from a ticket or an editor.

export const SAMPLE_VALUES = Object.freeze({
  // ---------- shared ----------
  "[feature]": "guest checkout",
  "[language]": "TypeScript",
  "[schema]": "orders(id, customer_id, status, total, created_at), customers(id, email, country)",

  // ---------- Developer ----------
  "[paste user story and acceptance criteria]":
    "As a returning shopper, I want to save my card at checkout so that I can pay faster next time.\n" +
    "AC1: A 'Save card' checkbox appears on the payment step.\nAC2: Saved cards show the last 4 digits only.\n" +
    "AC3: Shoppers can delete a saved card from their account page.",
  "[stack]": "React 18 and Node 20 stack with PostgreSQL",
  "[repo / folder]": "the web-shop repo, src/checkout",
  "[test command]": "npm test",
  "[acceptance criteria]": "guest shoppers can pay without an account and receive an order email",
  "[language / framework / version]": "Python 3.12 with Django 5.0",
  "[what you were doing]": "I run the migrations on a fresh database",
  "[paste error and stack trace]":
    "django.db.utils.ProgrammingError: relation \"orders_order\" does not exist\n" +
    "  File \"manage.py\", line 22, in <module>\n  File \"orders/migrations/0004_backfill.py\", line 12, in forwards",
  "[paste code or diff]":
    "export async function getUser(id: string) {\n  const res = await fetch(`/api/users/${id}`);\n  return res.json();\n}",
  "[Jest / JUnit / pytest]": "Jest",
  "[paste code]":
    "export function applyDiscount(total: number, code: string): number {\n" +
    "  if (code === 'SAVE10') return total * 0.9;\n  if (total > 100) return total - 5;\n  return total;\n}",
  "[PostgreSQL / MySQL / SOQL]": "PostgreSQL",
  "[goal]": "returns the 10 customers with the highest order total in the last 30 days",
  "[ticket id]": "SHOP-482",
  "[paste diff or summary]":
    "Adds a saved-card option to the payment step, stores a Stripe payment method id per customer, " +
    "and adds a delete button on the account page.",
  "[paste logs, alerts and timeline]":
    "14:02 alert: checkout p95 latency 9 s\n14:05 logs: connection pool exhausted (max 20)\n" +
    "14:20 rolled back release 3.4.1\n14:31 latency back to normal",

  // ---------- SDET ----------
  "[feature or user story]": "saved cards at checkout",
  "[paste user story / acceptance criteria]":
    "As a returning shopper, I want to save my card at checkout so that I can pay faster next time.\n" +
    "AC1: A 'Save card' checkbox appears on the payment step.\nAC2: Saved cards show the last 4 digits only.",
  "[paste user story]":
    "As a shopper, I want to apply a discount code at checkout so that I pay the promotional price. " +
    "Only one code can be used per order.",
  "[user flow, e.g. login then create an opportunity]": "log in, add two items to the cart and check out",
  "[app or URL]": "https://staging.shop.example.com",
  "[endpoint, e.g. POST /orders]": "POST /orders",
  "[Playwright request / RestAssured / pytest]": "Playwright request",
  "[paste OpenAPI spec or sample request and response]":
    "POST /orders {\"items\":[{\"sku\":\"A1\",\"qty\":2}]} -> 201 {\"id\":\"o_1\",\"status\":\"pending\",\"total\":42.5}",
  "[Playwright / Selenium / Cypress]": "Playwright",
  "[paste test code and failure logs]":
    "test('adds to cart', async ({ page }) => {\n  await page.click('#add');\n  await page.waitForTimeout(500);\n" +
    "  expect(await page.textContent('.count')).toBe('1');\n});\nError: expected '1', received '0' (fails 1 in 5 runs on CI)",
  "[entity or form]": "the customer sign-up form",
  "[JSON / CSV / SQL inserts]": "JSON",
  "[paste release notes, changed modules or PR list]":
    "Release 3.5: new saved-card flow (payments), faster search (catalog), " +
    "upgraded Node 18 to 20 (all services), fixed VAT rounding (invoices).",
  "[paste notes, environment, build]":
    "Clicked Pay twice quickly on the payment step and got charged twice. Chrome 131 on Windows 11, " +
    "staging, build 3.4.2.",
  "[Playwright / Jest / pytest]": "Playwright",
  "[k6 / JMeter / Locust]": "k6",
  "[endpoint or user journey]": "the search then add-to-cart journey",
  "[users / requests per second]": "500 concurrent users",

  // ---------- Manager ----------
  "[people, days off, average velocity]": "5 engineers, 3 days off in total, average velocity 34 points",
  "[paste candidate backlog items with estimates]":
    "SHOP-501 Saved cards (8)\nSHOP-502 Order history filters (5)\nSHOP-503 VAT report export (3)\n" +
    "SHOP-504 Upgrade payment SDK (5)\nSHOP-505 Fix flaky checkout test (2)",
  "[feature or epic]": "saved payment methods",
  "[RICE / WSJF / MoSCoW]": "RICE",
  "[paste backlog items]":
    "Saved cards\nOrder history filters\nVAT report export\nDark mode\nUpgrade payment SDK\nGuest checkout",
  "[audience, e.g. leadership]": "leadership",
  "[paste sprint board summary or notes]":
    "Sprint 14: 28 of 34 points done. Saved cards in QA. Payment SDK upgrade blocked on vendor sandbox access. " +
    "2 engineers out next week.",
  "[N]": "6",
  "[paste data]":
    "Sprint, velocity, carry-over, cycle time (days), escaped defects\n9, 30, 4, 3.1, 1\n10, 34, 2, 2.8, 0\n" +
    "11, 28, 7, 4.0, 3\n12, 31, 5, 3.6, 2",
  "[paste retro notes]":
    "Good: pairing on the payment work. Bad: too many meetings, flaky CI, unclear acceptance criteria. " +
    "Try: no-meeting Wednesdays.",
  "[version]": "3.5.0",
  "[paste test summary and open bug list]":
    "Regression: 412 passed, 3 failed. Open bugs: 1 high (double charge on retry), 4 medium, 9 low.",
  "[project]": "the payments platform migration",
  "[paste project context]":
    "We are moving card payments from our in-house gateway to Stripe by end of Q1. Three teams involved; " +
    "the vendor contract is not signed yet.",
  "[team member's role]": "a senior backend engineer",
  "[topic]": "missed code review turnaround",
  "[technical issue or decision]": "yesterday's 40-minute checkout outage",
});

/** Fill every placeholder in a template with its sample value. Throws if a placeholder has no sample. */
export function fillTemplate(text, brackets) {
  let out = "";
  let at = 0;
  for (const b of brackets) {
    if (!(b.text in SAMPLE_VALUES)) throw new Error(`No sample value for ${b.text}`);
    out += text.slice(at, b.start) + SAMPLE_VALUES[b.text];
    at = b.end;
  }
  return out + text.slice(at);
}
