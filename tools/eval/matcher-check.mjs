// EVL-01 B2: fixed tune-only matcher probes with one available and one absent
// request per case. Expected keys stay in the local config, outside model inputs.
import { EvalFailure, resolveFacts } from "../../shared/eval/protocol.js";
import { guard } from "./ollama.mjs";
import { localClient } from "./local-client.mjs";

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

export async function matcherCheck(session, config) {
  const client = localClient(session, config.roles);
  const { probes, minimum } = config.matcherPlan;
  let matched = 0, abstained = 0;
  const results = [];
  for (const { id, job, items, expected } of probes) {
    const c = config.cases.find(c => c.id === id);
    guard(c?.split === "tune" && expected.every(key => key === null || c.facts.some(f => f.key === key)), "matcher_fixture");
    try {
      const records = await resolveFacts(c, job, items, (job, system, data, validate) =>
        client.call({ id, job, label: job, system, user: JSON.stringify(data) }, validate));
      const actual = records.map(r => r.key);
      actual.forEach((key, i) => {
        if (key === expected[i]) {
          if (key === null) abstained++;
          else matched++;
        }
      });
      results.push({ id, expected, actual });
    } catch (error) {
      if (!(error instanceof EvalFailure) || error.kind === "runner") throw error;
      results.push({ id, error: error.code });
    }
  }
  return { matched, abstained, minimum, passed: matched >= minimum.matched && abstained >= minimum.abstained,
    retries: client.attempts.filter(a => a.attempt > 1).length, results };
}
