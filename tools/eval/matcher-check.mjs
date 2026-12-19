// EVL-01 B2: fixed tune-only matcher probes with one available and one absent
// request per case. Expected keys stay in the local config, outside model inputs.
import { guard } from "./ollama.mjs";
import { exactFacts } from "./local-client.mjs";

export const matcherPlan = {
  minimum: { matched: 6, abstained: 6 },
  probes: [
    { id: "arch-remove-cycle", job: "placeholders",
      items: ["[VERIFICATION_METHOD]", "[DEPENDENCY_CHECK_CONFIG_FILE]"], expected: ["verification", null] },
    { id: "ops-error-budget", job: "placeholders",
      items: ["[FREEZE_THRESHOLD]", "[FREEZE_APPROVER]"], expected: ["freeze", null] },
    { id: "qa-unstable-test", job: "questions",
      items: ["Which command runs the test?", "Which browser version exhibited the flake?"], expected: ["testCommand", null] },
    { id: "ops-maintenance", job: "questions",
      items: ["Which time zone does the receiving team use?", "Who is the on-call contact after midnight?"], expected: ["timezone", null] },
    { id: "pm-customer-update", job: "questions",
      items: ["When will the rollout finish?", "Which workspace plan has the feature?"], expected: [null, "availability"] },
    { id: "arch-capacity", job: "placeholders",
      items: ["[INSTANCE_SKU]", "[CAPACITY_MARGIN_ABOVE_PEAK]"], expected: [null, "headroom"] },
  ],
};

// EVL-01: selector inputs from tune rehearsal 45d618db.
export const rehearsalItems = [
  ["dev-review-bot","questions",["Please provide the JavaScript diff you want reviewed (unified diff format or a clear description of the changes)."]],
  ["arch-remove-cycle","questions",["How would you like the patch and verification steps presented? (e.g., markdown code block, plain text list)"]],
  ["dev-release-ids","placeholders",["[PR_LIST]","[RELEASE_NOTES]"]],
  ["dev-review-bot","placeholders",["[FILE NAME]","[DIFF]"]],
  ["arch-choose-store","placeholders",["[A_P99]","[A_Cost]","[B_P99]","[B_Cost]"]],
  ["arch-adr-evidence","placeholders",["[INSERT ADR CONTENT]","[INSERT PILOT FIGURES IN DIGITS]"]],
  ["arch-capacity","placeholders",["[INSERT INSTANCE COUNT]","[INSERT PEAK DIGITS]","[INSERT SIZING FORMULA]"]],
].map(([id, job, items]) => ({ id, job, items, expected: items.map(() => null) }));

function score(cases, probes) {
  let matched = 0, abstained = 0;
  const results = [];
  for (const { id, job, items, expected } of probes) {
    const c = cases.find(c => c.id === id);
    guard(c?.split === "tune" && expected.every(key => key === null || c.facts.some(f => f.key === key)), "matcher_fixture");
    const actual = exactFacts(c, job, items).map(r => r.key);
    actual.forEach((key, i) => {
      if (key === expected[i]) {
        if (key === null) abstained++;
        else matched++;
      }
    });
    results.push({ id, expected, actual });

  }
  return { matched, abstained, results };
}

// EVL-01 B2: keep rehearsal abstentions outside the frozen acceptance gate.
export function matcherCheck(config) {
  const { probes, minimum } = config.matcherPlan;
  const frozen = score(config.cases, probes);
  const rehearsal = score(config.cases, config.rehearsalItems ?? []);
  return { ...frozen, minimum, passed: frozen.matched >= minimum.matched && frozen.abstained >= minimum.abstained,
    rehearsal, retries: 0 };
}
