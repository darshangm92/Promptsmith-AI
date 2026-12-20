// EVL-01: a tune-only timing check and a distinct, trial-gated baseline.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EvalFailure } from "../../shared/eval/protocol.js";
import { summarize, usageSummary } from "../../shared/eval/summary.js";
import { evaluate } from "./pipeline.mjs";
import { localClient } from "./local-client.mjs";
import { guard } from "./ollama.mjs";
import { openJournal, runPath, sha } from "./local-journal.mjs";
import { trial } from "./trial.mjs";

// EVL-01: Ollama prints parameter groups in map order. Stable sorting by name
// retains every original line and the order of repeated values (such as stop).
export function normalizePins(pins) {
  const models = Object.fromEntries(Object.entries(pins.models).map(([name, model]) => {
    const lines = model.parameters.split("\n");
    const key = line => /^\S+/.exec(line)?.[0];
    // Only reorder complete printed entries. Keep unfamiliar formats opaque.
    if (lines.every(line => /^\w+[ \t]+\S/.test(line))) {
      lines.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
    }
    return [name, { ...model, parameters: lines.join("\n") }];
  }));
  return { ...pins, models };
}

// EVL-01: replay the complete blinded trial offline before trusting a winner.
// A missing vote, different prompt or edited summary cannot select the judge.
export async function selectedJudge(parent, id, calibration, items, casesSha256) {
  const { started, runId, ...saved } = JSON.parse(readFileSync(join(runPath(parent, id), "config.json"), "utf8"));
  guard(runId === id && saved.profile === "local" && saved.mode === "trial" &&
    saved.casesSha256 === casesSha256 &&
    sha({ ...saved.calibration, pins: normalizePins(saved.calibration.pins) }) ===
    sha({ ...calibration, pins: normalizePins(calibration.pins) }), "trial_configuration");
  const journal = openJournal(parent, saved, id, true);
  const result = await trial({ journal, quiet: true }, items, calibration.seed);
  journal.finish(result);
  guard(result.winner, "no_qualified_judge");
  return result.winner;
}

// EVL-01: bounded local timing sample. No scoring or holdout work.
export async function check(session, roles, c) {
  guard(c.split === "tune" && c.id === "arch-choose-store", "check_case");
  const client = localClient(session, roles);
  const { id } = c;
  const payload = { mode: "AUTO", requestType: "Auto-detect", roughPrompt: c.roughPrompt, targetAI: c.target };
  const operations = [
    () => client.call({ id, job: "forge", label: "initial", payload }),
    () => client.call({ id, job: "answer", label: "A", user: c.roughPrompt + "\n\nInput:\n" + c.input }),
    () => client.resolveFacts(c, "questions", ["Who will read the result?"]),
  ];
  const failures = [];
  for (const operation of operations) {
    try { await operation(); } catch (err) {
      if (!(err instanceof EvalFailure) || err.kind === "runner") throw err;
      failures.push({ kind: err.kind, code: err.code });
    }
  }
  return { usage: usageSummary(client.attempts), attempts: client.attempts, failures };
}

export async function baseline(session, config) {
  const start = performance.now();
  if (config.mode === "rehearsal") {
    guard(config.cases.length === 8 && config.cases.every(c => c.split === "tune"), "rehearsal_cases");
  }
  const client = localClient(session, config.roles);
  const evaluation = await evaluate(config.cases, client, config.calibration.seed, session.journal.append);
  if (config.mode === "rehearsal") return rehearsalSummary(evaluation, client.attempts, Math.round(performance.now() - start));
  const summary = summarize(evaluation, client);
  summary.scoreSha256 = sha(evaluation);
  summary.contexts = {};
  for (const { model, context } of client.attempts) {
    if (context && context.required > (summary.contexts[model]?.required ?? 0)) summary.contexts[model] = context;
  }
  return summary;
}

// EVL-01: process coverage and timing only for the tune rehearsal.
function rehearsalSummary({ controls, results, stopped }, attempts, elapsedMs) {
  const perCase = results.map(row => ({
    id: row.id, auditPassed: !!row.audit, factsSupplied: row.facts.supplied.C.map(f => f.key),
    comparedCB: row.comparisons.CB.outcome !== "failure", failures: row.failures,
  }));
  const comparisonsCB = perCase.filter(row => row.comparedCB).length;
  const controlMs = usageSummary(attempts.filter(a => a.job === "control")).latencyMs;
  const usage = usageSummary(attempts);
  const peakContext = {};
  for (const { model, usage, context, job, id } of attempts) {
    if (!usage) continue;
    const tokens = usage.input + usage.output;
    if (tokens > (peakContext[model]?.tokens ?? 0)) {
      peakContext[model] = { id, job, tokens, input: usage.input, output: usage.output, loaded: context.loaded };
    }
  }
  return {
    controls: controls.map(({ id, passed }) => ({ id, passed })), stopped, perCase,
    auditsPassed: perCase.filter(row => row.auditPassed).length,
    factsSupplied: perCase.reduce((sum, row) => sum + row.factsSupplied.length, 0),
    comparisonsCB, calls: usage.calls, retries: usage.retries, peakContext, elapsedMs,
    byJob: Object.fromEntries([...new Set(attempts.map(a => a.job))].map(job => {
      const { calls, retries, latencyMs } = usageSummary(attempts.filter(a => a.job === job));
      return [job, { calls, retries, latencyMs }];
    })),
    slowForge: attempts.filter(a => a.job === "forge" && a.latencyMs > 180000)
      .map(({ id, label, latencyMs }) => ({ id, label, latencyMs })),
    estimatedBaselineMs: comparisonsCB === perCase.length ?
      Math.round(elapsedMs + (36 / perCase.length - 1) * (usage.latencyMs - controlMs)) : null,
  };
}
