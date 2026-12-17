// EVL-01: calibration measures the judge itself. Do not use the O7 winner,
// resample malformed votes, or offer case IDs, keys to the test or holdouts.
import { baseline, orders, evidence, judgePayload, judgeSystem, normalizeVerdict, EvalFailure } from "../../shared/eval/protocol.js";
import { validateAnswer } from "../../shared/eval/validation.js";
import { examples } from "./trial-pairs.mjs";
import { structuredReply } from "./client.mjs";
import { judges, localRoles, guard } from "./ollama.mjs";
import { localCall } from "./local-call.mjs";

export const rule = { correct: 42, agreement: 20, orders: 48, attempts: 1, requireMoE: true,
  rank: ["correct desc", "agreement desc", "malformed asc", "latencyMs asc", "listed order"] };

export function questions(cases, seed) {
  const tune = cases.filter(c => c.split === "tune");
  guard(tune.length === 24 && new Set(tune.map(c => c.id)).size === 24, "trial_split");
  return tune.flatMap(c => {
    const pair = examples[c.id];
    guard(pair?.length === 2 && pair[0] !== pair[1], "trial_fixture");
    const [R, W] = pair.map(raw => evidence(validateAnswer(c, raw, c.facts), c.facts, c.facts));
    guard(!["FAIL", "VALIDATOR ERROR"].includes(R.validation), "trial_reference");
    const candidates = { R, W };
    return orders(seed, c.id, "RW").map(order => {
      const data = judgePayload(c, baseline(c).task, candidates[order[0]], candidates[order[1]]);
      return { id: c.id, order, data };
    });
  });
}

// EVL-01: denominators include every malformed reply and transport failure.
export function rank(votes) {
  const scores = judges.map(model => {
    const rows = votes.filter(v => v.model === model);
    const groups = Object.values(Object.groupBy(rows, v => v.id));
    guard(rows.length === rule.orders && groups.length === 24 && groups.every(g =>
      g.length === 2 && g.some(v => v.label === "RW") && g.some(v => v.label === "WR")), "trial_incomplete");
    const correct = rows.filter(v => v.winner === "R").length;
    const agreement = groups.filter(([a, b]) => ["R", "W"].includes(a.winner) && a.winner === b.winner).length;
    const malformed = rows.filter(v => v.malformed).length;
    const failures = rows.filter(v => v.error && !v.malformed).length;
    const latencyMs = rows.reduce((sum, v) => sum + v.latencyMs, 0);
    const duration = rows.reduce((sum, v) => sum + (v.usage?.ns ?? 0), 0);
    const tokens = rows.reduce((sum, v) => sum + (v.usage?.output ?? 0), 0);
    return { model, correct, agreement, malformed, failures, latencyMs, tokens,
      tokensPerSecond: duration ? tokens * 1e9 / duration : null,
      moe: model !== "qwen3.8:27b",
      eligible: model !== "qwen3.8:27b" && correct >= rule.correct && agreement >= rule.agreement };
  });
  const best = scores.filter(s => s.eligible).sort((a, b) => b.correct - a.correct || b.agreement - a.agreement ||
    a.malformed - b.malformed || a.latencyMs - b.latencyMs)[0];
  return { scores, winner: best?.model ?? null };
}

export async function trial(session, items, seed) {
  const votes = [];
  for (const model of judges) {
    const role = localRoles(model, seed).judge;
    for (const { id, order, data } of items) {
      const event = { model, id, label: order, job: "judge", attempt: 1 };
      try {
        const text = await localCall(session, role, event, [
          { role: "system", content: judgeSystem }, { role: "user", content: JSON.stringify(data) },
        ]);
        const value = structuredReply(text, event, v => normalizeVerdict(v, data));
        event.winner = value.winner === "first" ? order[0] : value.winner === "second" ? order[1] : value.winner;
      } catch (err) {
        if (!(err instanceof EvalFailure) || err.kind === "runner") throw err;
        event.error = err.code;
        event.malformed = err.kind === "validation" || ["invalid_json", "schema_validation", "empty_response"].includes(err.code);
      }
      session.journal.append("vote", event);
      votes.push(event);
      if (!session.quiet) console.log(model, votes.length, id, order, event.winner ?? event.error, event.latencyMs);
    }
  }
  return { ...rank(votes), votes };
}
