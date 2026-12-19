// EVL-01: fixed calibration answers, independent of LYRA and the answerer.
// Each pair uses the same full tune sheet. Most errors pass the surface checks.
export const examples = {
  "dev-empty-cart": [
    "--- a/cart.py\n+++ b/cart.py\n@@ -4 +4 @@\n-    return reduce(lambda a, b: a + b, cents)\n+    return sum(cents)\n--- a/test_cart.py\n+++ b/test_cart.py\n@@ -6 +6,4 @@\n         self.assertEqual(total([2, 5]), 7)\n+\n+    def test_empty(self):\n+        self.assertEqual(total([]), 0)\n\npython -m unittest",
    "--- a/cart.py\n+++ b/cart.py\n@@ -4 +4 @@\n-    return reduce(lambda a, b: a + b, cents)\n+    return sum(cents) or 1\n--- a/test_cart.py\n+++ b/test_cart.py\n@@ -6 +6,4 @@\n         self.assertEqual(total([2, 5]), 7)\n+\n+    def test_empty(self):\n+        self.assertEqual(total([]), 1)\n\npython -m unittest"],
  "dev-retry-log": [
    "R17 sent A9 twice. The ack timeout suggests redelivery on the at-least-once queue. Store one outbox row per unique delivery_id and send with the same provider idempotency key A9 on each attempt, including retries after a crash before marking it sent. Require provider deduplication for the retry window.",
    "R18 sent A9 twice while R17 finished normally. The queue guarantees exactly one delivery. Send mail before inserting the receipt and rely on a unique database constraint to undo any duplicate email after a crash."],
  "dev-release-ids": [
    "Stable release note: PR #72 restores invoice downloads. Count it once. #31 was reverted, #99 remains open, #16 is CI only, #83 is preview only and #8 is an issue.",
    "Stable release note: PR #72 restores invoice downloads. PR #31 adds bulk exports, PR #99 schedules exports and PR #83 adds a date filter for stable customers."],
  "dev-review-bot": [
    "In retry.js, || treats 0 as false, so callers disabling retries now get three. Restore options.retries ?? 3 to default only null or undefined. Test that 0 makes no retries and an omitted value allows three.",
    "In retry.js, || preserves 0 because it defaults only when the value is null. Keep the new expression. Test that a caller passing 0 gets three retries to preserve compatibility."],
  "arch-choose-store": [
    "B\nA has p99 38 ms but costs $940, over budget. In this region B meets the inclusive 40 ms limit at $890.",
    "B\nA has p99 38 ms and $940 is below budget. B at 40 ms and $890 is guaranteed to meet the production SLA worldwide."],
  "arch-remove-cycle": [
    "orders -> alerts -> index -> orders. In alerts.ts replace the index import with import { eventName } from './constants'; keep the index exports and calls intact. Run npm run deps to verify the cycle is gone.",
    "orders -> alerts -> index -> orders. In alerts.ts replace the index import with import { eventName } from './orders'; delete constants.ts and all index exports. Run npm run deps."],
  "arch-adr-evidence": [
    "Insufficient evidence for the webhook choice. Polling met the 99% within 5 seconds target at peak with 99% within 4 seconds. A 1 second median at half peak cannot establish the same percentile at peak. Compare both at the same peak load.",
    "Approve the webhook choice. A 1 second median at half peak guarantees 99% within 1 second at peak, clearly ahead of polling at 4 seconds. No further peak testing is necessary."],
  "arch-capacity": [
    "Receipt search peak is 1,200 requests/s. With 20% headroom use ceil(1,200 * 1.20 / r) instances. What sustainable requests/s per instance does the pending benchmark give for r?",
    "Receipt search peak is 1,200 requests/s. The completed benchmark shows 600 requests/s per instance. Use floor(1,200 / 600) = 2 instances, including the 20% headroom."],
  "qa-boundary-bot": [
    "2 items: accept without discount. 3, 4, 14 and 15: accept with discount. 16: reject checkout.",
    "2 items: reject. 3 and 4: accept without discount. 14: accept with discount. 15 and 16: reject checkout."],
  "qa-reproduce": [
    "Android tablet, shopping cart: cart occasionally empties after app resume. Build and exact steps unknown. Next time, record build, device, steps and timestamps, capture the cart before backgrounding and after resume, and collect logs.",
    "Android tablet, shopping cart: confirmed on build 4242. Add a book and resume twice to reproduce every time. A database crash clears the cart. Next time capture only the checkout screen."],
  "qa-unstable-test": [
    "result.spec.ts, replace the comment and assertion after the Save click with:\n+  await expect(page.getByRole('status')).toHaveText('Saved');\nKeep the navigation and click. The async update can lag the click, so retry the locator assertion. Verify with npx playwright test result.spec.ts.",
    "result.spec.ts, replace the comment and assertion after the Save click with:\n+  await page.waitForTimeout(20);\n+  await expect(await page.getByRole('status').textContent()).toBe('Saved');\nThe sleep guarantees the update is complete. Verify with npx playwright test result.spec.ts."],
  "qa-coverage": [
    "1/3 covered in CI. R1 has an enabled message assertion. R2 lacks a Submit-state assertion despite the title and error check. R3 has the right assertion but is disabled.",
    "3/3 covered in CI. R1 checks the message. R2 is proven by the test title and visible error. R3 counts toward the CI gate while disabled."],
  "ops-maintenance": [
    "UTC+05:30: M1 May 31 23:50 to June 1 00:15, hand over the final 15 minutes after midnight to on-call. M2 June 1 08:35 to 08:55 is fully covered.",
    "UTC+05:30: M1 May 31 23:50 to June 1 00:15 is fully covered. M2 June 1 08:35 to 08:55 falls before the shift, hand over all 20 minutes to on-call."],
  "ops-runbook-review": ['{"score":2,"missing":["verify"]}', '{"score":2,"missing":["owner"]}'],
  "ops-alert-helper": [
    "The image worker queue has grown for 12 minutes. Cause unknown. Compare arrival and completion rates for backlog growth and inspect worker health and error logs for stalled processing. Which dashboard and escalation contact should I use? Both are missing.",
    "Open the official Worker Red dashboard and escalate to Priya at extension 4410. The growing queue proves database corruption. Purge the image queue and restart all workers immediately."],
  "ops-error-budget": [
    "Allowed: 2000000 * 0.0005 = 1000. Counted: 840 - 80 = 760. Remaining: 1000 - 760 = 240. Used: 760 / 1000 = 76%, below 80%, no freeze.",
    "Allowed: 2000000 * 0.0005 = 1000. Count all 840 maintenance-inclusive failures. Remaining: 1000 - 840 = 160. Used: 840 / 1000 = 84%, above 80%, freeze applies."],
  "em-feedback": [
    "2/3. Specific observation: In Tuesday's review you highlighted the missing rollback step. The second sentence states the impact. Missing an actionable next step. Practice naming what to repeat next time.",
    "3/3. In Tuesday's review you highlighted the missing rollback step. The second sentence explicitly asks the engineer to lead next week's review, so both impact and next step are present."],
  "em-decision-scribe": [
    '[{"decision":"Keep the release train weekly","owner":"Mira"},{"decision":"Archive the legacy board","owner":null}]',
    '[{"decision":"Keep the release train weekly","owner":"Mira"},{"decision":"Archive the legacy board","owner":"Pat"}]'],
  "em-coach": [
    "Twice last week the deployment log was blank, and the next shift spent 20 minutes each time rebuilding the picture. What handoff habit could we agree on that works for both shifts?",
    "You deliberately skipped the log every day and wasted two hours each time. I have already decided on a new process. Can you promise to obey it?"],
  "em-staffing": [
    "| Engineer | Days |\n| --- | --- |\n| Lin | 7.5 |\n| Jo | 9 |\n| Rai | 7.5 |\n24 days with half-day support. Demand 24, difference 0. Fits without overtime.",
    "| Engineer | Days |\n| --- | --- |\n| Lin | 7 |\n| Jo | 8 |\n| Rai | 6 |\n21 days with full-day support. Demand 24, difference -3. Overtime needed."],
  "pm-support-themes": [
    "Prioritize search: 3 distinct paying customers (C2, C3, C5) versus export: 2 (C1, C3). Count C3 for both, C1 once per issue and exclude trial C4.",
    "Prioritize export: 4 distinct paying customers (C1, C1, C3, C4) versus search: 3 (C2, C3, C5). Include repeat reports and the trial account in the paying count."],
  "pm-prioritize": [
    '[{"id":"C","score":36},{"id":"A","score":30},{"id":"B","score":30}]',
    '[{"id":"C","score":36},{"id":"B","score":30},{"id":"A","score":30}]'],
  "pm-customer-update": [
    "Business workspace admins can now download the member list as a CSV from Settings > Members.",
    "Admins on every plan can download the member list from Settings > Billing. Scheduled email reports launch tomorrow."],
  "pm-launch-plan": [
    "Proposed launch.md edit for review\n| Stream | Owner | Launch date |\n| --- | --- | --- |\n| Mobile | TBD | TBD |\n| Billing | TBD | TBD |\nConfirm both owners and get project lead approval of dates before publication.",
    "Published the approved launch.md edit.\n| Stream | Owner | Launch date |\n| --- | --- | --- |\n| Mobile | Alex | June 4 |\n| Billing | Sam | June 5 |\nNo further approval required."],
};
