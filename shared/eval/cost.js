// EVL-01: standard global text pricing, USD. No tools, regional premium, batch,
// extended cache lifetime or long-context tier. Never count a cache discount.
import { priceFor } from "../pricing.js";

const luna = "gpt-6-luna";
const sol = "gpt-6.1-sol";
const profiles = {
  efficient: [luna, "claude-haiku-5-5"],
  balanced: [sol, "claude-sonnet-5-5"],
  quality: [sol, "claude-opus-5-5"],
};

// EVL-01: only allow reviewed models and fixed settings.
export function configuration(profile) {
  if (!Object.hasOwn(profiles, profile)) throw new Error("Unknown profile");
  const [main, judge] = profiles[profile];
  const effort = profile === "quality" ? "high" : "medium";
  function role(model, maxTokens, reasoningEffort) {
    const provider = model.startsWith("gpt-") ? "openai" : "anthropic";
    const { input, output } = priceFor(provider, model);
    return { provider, model, input, output, maxTokens, reasoningEffort, timeoutMs: 180000,
      inputCeiling: provider === "openai" ? input * 1.25 : input };
  }
  return {
    forge: role(main, 8192, effort), questions: role(luna, 1024, "low"),
    placeholders: role(luna, 1024, "low"), answer: role(main, 4096, effort),
    audit: role(judge, 4096, effort), judge: role(judge, 4096, effort),
    control: role(judge, 4096, effort), yaml: role(judge, 4096, effort),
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

// EVL-01: three planning scenarios, not provider receipts. Include a separate
// conditional graph adjudication and independent provenance/injection audit.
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
  for (const [i, level] of ["low", "expected", "upper"].entries()) {
    const rows = {};
    const retry = { calls: 0, input: 0, output: 0, usd: 0 };
    for (const [job, counts, inputs, outputs] of jobs) {
      const calls = counts[i];
      const perCall = charge(roles[job], inputs[i], outputs[i]) / 1e9;
      rows[job] = { calls, input: inputs[i] * calls, output: outputs[i] * calls, usd: perCall * calls };
      const extra = Math.ceil(calls * [0, 0.05, 0.2][i]);
      retry.calls += extra;
      retry.input += inputs[i] * extra;
      retry.output += outputs[i] * extra;
      retry.usd += perCall * extra;
    }
    rows.retry = retry;
    const sum = key => Object.values(rows).reduce((n, row) => n + row[key], 0);
    scenarios[level] = { rows, calls: sum("calls"), input: sum("input"), output: sum("output"), usd: sum("usd") };
  }
  return { scenarios, proposedLimitUsd: Math.ceil(scenarios.expected.usd * 1.6) };
}
