// EVL-01: standard global text pricing, USD. No tools, regional premium, batch,
// extended cache lifetime or long-context tier. Never count a cache discount.
import { priceFor } from "../pricing.js";
import { DEFAULT_SETTINGS } from "../constants.js";
import { isOpenAIReasoning } from "../providers.js";

export const maxRetries = 2;
export const maxInputBound = 95000;
export const structuredJob = job => !["forge", "answer"].includes(job);

const luna = "gpt-6-luna";
const sol = "gpt-6.1-sol";
// EVL-01: documented output capacities for these exact profiles. Check
// compatibility up front. Never negotiate a smaller experimental budget.
const outputCapacity = new Map([luna, sol, "claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]
  .map(model => [model, 128000]));
const profiles = {
  efficient: [luna, "claude-haiku-5-5"],
  balanced: [sol, "claude-sonnet-5-5"],
  quality: [sol, "claude-opus-5-5"],
};

// EVL-01 O8: answers and judge jobs share an output cap, independent of
// production Forge, fact matching and the typical usage estimates below.
export function configuration(profile) {
  if (!Object.hasOwn(profiles, profile)) throw new Error("Unknown profile");
  const [main, judge] = profiles[profile];
  if (!isOpenAIReasoning(main)) throw new Error("Unverified Forge model");
  const effort = profile === "quality" ? "high" : "medium";
  const evaluationMaxTokens = 16000;
  function role(model, maxTokens, reasoningEffort) {
    if (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || !(maxTokens <= outputCapacity.get(model))) {
      throw new Error("Unsupported output limit");
    }
    const provider = model.startsWith("gpt-") ? "openai" : "anthropic";
    const { input, output } = priceFor(provider, model);
    return { provider, model, input, output, maxTokens, reasoningEffort, timeoutMs: 180000,
      inputCeiling: provider === "openai" ? input * 1.25 : input };
  }
  return {
    forge: role(main, DEFAULT_SETTINGS.advanced.reasoningMaxTokens, effort), questions: role(luna, 1024, "low"),
    placeholders: role(luna, 1024, "low"), answer: role(main, evaluationMaxTokens, effort),
    audit: role(judge, evaluationMaxTokens, effort), judge: role(judge, evaluationMaxTokens, effort),
    control: role(judge, evaluationMaxTokens, effort), yaml: role(judge, evaluationMaxTokens, effort),
  };
}

// EVL-01: integer nanodollars so every reservation rounds up, even at sub-cent prices.
function charge(role, input, output) {
  return input * Math.ceil(role.inputCeiling * 1000) + output * Math.ceil(role.output * 1000);
}

export function budget(limitUsd) {
  const cap = limitUsd === null ? Infinity : Math.floor(limitUsd * 1e9);
  if (limitUsd !== null && (!Number.isSafeInteger(cap) || cap <= 0)) throw new Error("Invalid spending limit");
  let held = 0;
  return {
    get heldUsd() { return held / 1e9; },
    reserve(role, inputBound) {
      const maximum = charge(role, inputBound, role.maxTokens);
      if (!Number.isSafeInteger(maximum) || maximum <= 0 || maximum > cap - held) return null;
      held += maximum;
      let settled = false;
      return {
        maximumUsd: maximum / 1e9,
        settle(usage) {
          if (settled) throw new Error("Already settled");
          settled = true;
          if (!usage) return; // A lost response can still be billed.
          const actual = charge(role, usage.input, usage.output);
          held += actual - maximum;
          if (actual > maximum || held > cap) throw new Error("Reservation exceeded");
        },
      };
    },
  };
}

// EVL-01: three usage scenarios. Count transport and malformed-reply allowances
// separately. The actual retry limit is shared. Neither implies a cache hit.
export function estimate(roles) {
  const jobs = [
    // job, low/expected/high calls, average input and output at each level
    ["forge", [36, 54, 72], [3700, 4100, 5200], [900, 1800, 4200]],
    ["questions", [0, 18, 36], [220, 350, 800], [50, 120, 500]],
    ["placeholders", [6, 24, 36], [220, 400, 1200], [50, 150, 600]],
    ["answer", [108, 108, 108], [250, 600, 2200], [220, 850, 2600]],
    ["audit", [36, 36, 36], [850, 1600, 4000], [200, 550, 1800]],
    ["judge", [216, 216, 216], [1250, 2400, 6000], [480, 900, 2400]],
    ["control", [4, 4, 4], [700, 820, 1000], [350, 600, 1400]],
    ["yaml", [0, 2, 3], [700, 1100, 3000], [150, 400, 1400]],
  ];
  const scenarios = {};
  const totals = entries => {
    const sum = key => entries.reduce((n, row) => n + row[key], 0);
    return { calls: sum("calls"), input: sum("input"), output: sum("output"), usd: sum("usd") };
  };
  for (const [i, level] of ["low", "expected", "upper"].entries()) {
    const rows = {};
    const transport = [];
    const malformed = [];
    const providers = { openai: [], anthropic: [] };
    for (const [job, counts, inputs, outputs] of jobs) {
      const calls = counts[i];
      const perCall = charge(roles[job], inputs[i], outputs[i]) / 1e9;
      const line = n => ({ calls: n, input: inputs[i] * n, output: outputs[i] * n, usd: perCall * n });
      rows[job] = line(calls);
      const extra = Math.ceil(calls * [0, 0.05, 0.2][i]);
      const recovery = structuredJob(job) ? extra : 0;
      transport.push(line(extra));
      malformed.push(line(recovery));
      providers[roles[job].provider].push(line(calls + extra + recovery));
    }
    rows.retry = totals(transport);
    rows.malformedRetry = totals(malformed);
    scenarios[level] = { rows, ...totals(Object.values(rows)),
      providers: { openai: totals(providers.openai), anthropic: totals(providers.anthropic) } };
  }
  // EVL-01: stress bound before a cap, assuming no reservation is released.
  const stress = totals(jobs.map(([job, counts]) => {
    const calls = counts[2] * (1 + maxRetries);
    const role = roles[job];
    return { calls, input: calls * maxInputBound, output: calls * role.maxTokens,
      usd: calls * charge(role, maxInputBound, role.maxTokens) / 1e9 };
  }));
  const largestReservationUsd = Math.max(...Object.values(roles).map(role =>
    charge(role, maxInputBound, role.maxTokens) / 1e9));
  return { scenarios, stress, largestReservationUsd,
    proposedLimitUsd: Math.ceil(scenarios.upper.usd * 1.1 + largestReservationUsd) };
}
