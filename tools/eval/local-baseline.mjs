// EVL-01: a tune-only timing check and a distinct, trial-gated baseline.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EvalFailure, resolveFacts } from "../../shared/eval/protocol.js";
import { summarize, usageSummary } from "../../shared/eval/summary.js";
import { evaluate } from "./pipeline.mjs";
import { localClient } from "./local-client.mjs";
import { guard } from "./ollama.mjs";
import { openJournal, runPath, sha } from "./local-journal.mjs";
import { trial } from "./trial.mjs";

// EVL-01: replay the complete blinded trial offline before trusting a winner.
// A missing vote, different prompt or edited summary cannot select the judge.
export async function selectedJudge(parent, id, calibration, items, casesSha256) {
  const { started, runId, ...saved } = JSON.parse(readFileSync(join(runPath(parent, id), "config.json"), "utf8"));
  guard(runId === id && saved.profile === "local" && saved.mode === "trial" &&
    saved.casesSha256 === casesSha256 && sha(saved.calibration) === sha(calibration), "trial_configuration");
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
    () => resolveFacts(c, "questions", ["Who will read the result?"], (job, system, data, validate) =>
      client.call({ id, job, label: job, system, user: JSON.stringify(data) }, validate)),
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
  const client = localClient(session, config.roles);
  const evaluation = await evaluate(config.cases, client, config.calibration.seed, session.journal.append);
  const summary = summarize(evaluation, client);
  summary.scoreSha256 = sha(evaluation);
  summary.contexts = {};
  for (const { model, context } of client.attempts) {
    if (context && context.required > (summary.contexts[model]?.required ?? 0)) summary.contexts[model] = context;
  }
  return summary;
}
