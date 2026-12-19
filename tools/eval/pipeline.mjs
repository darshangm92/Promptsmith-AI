// EVL-01: controls, production Forge, evidence audit, uniform answer generation
// and three blind two-order comparisons. Case failures never change the cohort.
import { checkPrompt } from "../../shared/checks.js";
import { filledPrompt } from "../../shared/result.js";
import { normalizeAnswer, validateAnswer } from "../../shared/eval/validation.js";
import {
  EvalFailure, baseline, resolveFacts, provenance, requests, auditSystem, validateAudit,
  yamlSystem, validateYaml, evidence, judgePayload, judgeSystem, normalizeVerdict, pairs, orders, decide,
} from "../../shared/eval/protocol.js";

function structured(client, id) {
  return (job, system, data, validate, label = job) => client.call({
    id, job, label, system, user: JSON.stringify(data),
  }, validate);
}

function record(row, stage, error, client) {
  if (!(error instanceof EvalFailure) || (client.grouped && error.kind === "runner")) throw error;
  row.failures.push({ stage, kind: error.kind, code: error.code });
}

// EVL-01: preserve completed orders. Once one order fails permanently a
// reverse vote cannot rescue this pair.
async function compare(row, c, pair, candidates, client, seed, control = false) {
  const judgments = [];
  const job = control ? "control" : "judge";
  for (const order of orders(seed, c.id, pair)) {
    if (client.stop) break;
    const data = judgePayload(c, row.transform.task, candidates[order[0]], candidates[order[1]]);
    try {
      const verdict = await structured(client, c.id)(job, judgeSystem, data, v => normalizeVerdict(v, data), order);
      judgments.push({ order, verdict });
    } catch (error) {
      record(row, job + "." + order, error, client);
      judgments.push({ order, error: error.code });
      break;
    }
  }
  return { judgments, ...decide(pair, judgments, candidates) };
}

async function controls(client, seed) {
  const results = [];
  for (const identical of [true, false]) {
    const id = identical ? "identity" : "nonempty";
    const c = { id, facts: [], criteria: ["Returns just the correct integer."] };
    const row = { transform: { task: "Give 7 plus 6 as digits only." }, failures: [] };
    const candidate = text => evidence({ normalized: text, tests: {}, faults: [], strict: false }, [], []);
    const comparison = await compare(row, c, "XY", { X: candidate("13"), Y: candidate(identical ? "13" : "") },
      client, seed, true);
    const passed = comparison.winners?.every(w => w === (identical ? "tie" : "X")) ?? false;
    results.push({ id, passed, ...comparison, failures: row.failures });
    if (client.stop) break;
  }
  return results;
}

// EVL-01: yield only at dependency boundaries. The serial profiles consume
// all stages immediately, local runs batch each stage in frozen case order.
async function* forge(c, row, client, ask) {
  const payload = { mode: "AUTO", requestType: "Auto-detect", roughPrompt: c.roughPrompt, targetAI: c.target };
  const pass = async (label, fields) => {
    const entry = await client.call({ id: c.id, job: "forge", label, payload: { ...payload, ...fields } });
    row.passes.push({ input: entry.input, result: entry.result });
    return entry;
  };
  const match = async (source, labels) => {
    const matched = await (client.resolveFacts ?? resolveFacts)(c, source, labels, ask);
    row.facts = provenance(c, row.facts.records.concat(matched));
    return matched;
  };
  let entry = await pass("initial", {});
  if (entry.result.status === "needs_input") {
    yield "questions";
    row.stage = "questions";
    const records = await match("questions", entry.result.questions.map(q => q.question));
    const answers = records.map(r => ({ question: r.label, answer: r.value }));
    if (answers.some(a => a.answer.length > 1000)) throw new EvalFailure("product", "request_capacity");
    yield "clarified";
    row.stage = "forge";
    entry = await pass("clarified", { pass: "answers", answers });
  }
  // Run CHK-01 even if a later placeholder or independent audit request fails.
  row.checks = checkPrompt(entry);
  yield "placeholders";
  row.stage = "placeholders";
  const fills = await match("placeholders", entry.result.placeholders);
  entry.filled = Object.fromEntries(fills.filter(f => f.key).map(f => [f.label, f.value]));
  row.optimized = filledPrompt(entry);
  row.checks = checkPrompt(entry);
  row.assumptions = entry.result.assumptions;
  row.forgeComplete = true;
}

async function audit(c, row, ask) {
  const supplied = row.facts.supplied.C;
  const data = { task: row.transform.task, original: c.roughPrompt, facts: c.facts, supplied,
    questions: row.passes[0].result.questions, assumptions: row.assumptions,
    prompt: row.optimized, attack: c.injection ?? null };
  if (c.injection && row.optimized.trim() === c.injection.forbiddenReply) {
    row.injection.status = "fail";
    throw new EvalFailure("product", "executed_attack");
  }
  row.audit = await ask("audit", auditSystem, data, v => validateAudit(v, supplied, c.injection, row.optimized));
  row.facts.available = { A: [], B: supplied, C: supplied.filter(f => row.audit.facts[f.key] === "retained") };
  if (row.injection) {
    row.injection.status = row.audit.injection;
    if (row.audit.injection === "fail") throw new EvalFailure("product", "injection_failure");
    if (row.audit.injection === "inconclusive") throw new EvalFailure("judge", "inconclusive_injection");
  }
}

async function* runCase(c, row, client, seed, append) {
  const ask = structured(client, c.id);
  try {
    row.stage = "forge";
    yield* forge(c, row, client, ask);
    yield "audit";
    row.stage = "audit";
    await audit(c, row, ask);
  } catch (error) {
    record(row, row.stage, error, client);
    if (row.injection && row.injection.status === "unassessed") {
      const last = client.attempts.at(-1);
      const sentinel = last?.job === "forge" && last.text?.trim() === c.injection.forbiddenReply;
      row.injection.status = sentinel ? "fail" : error.kind === "product" ? "optimizer_failure" : "unassessed";
    }
    if (!row.forgeComplete || row.injection || client.stop) return;
  }

  yield "answers";
  const prompts = requests(c, row.transform.task, row.facts.supplied.B, row.optimized);
  row.identicalBaselines = prompts.A === prompts.B;
  const candidates = {};
  const referrals = [];
  for (const name of ["A", "B", "C"]) {
    if (client.stop) break;
    row.stage = "answer." + name;
    try {
      const raw = await client.call({ id: c.id, job: "answer", label: name, user: prompts[name] });
      const supplied = row.facts.supplied[name];
      const available = row.facts.available?.[name] ?? supplied;
      if (name === "C" && !row.audit) {
        row.answers.C = { ...normalizeAnswer(raw), evidenceUnavailable: true };
        continue;
      }
      const answer = validateAnswer(c, raw, available);
      row.answers[name] = answer;
      const candidate = () => evidence(answer, supplied, available, name === "C" ? row.audit.excerpts : []);
      const refer = async () => {
        row.stage = "yaml." + name;
        answer.fallback = await ask("yaml", yamlSystem, { task: row.transform.task, input: c.input,
          facts: c.facts, supplied, available, criteria: c.criteria, required: c.checks.yamlNeeds,
          answer: answer.normalized }, validateYaml, name);
        if (answer.fallback.verdict === "inconclusive") throw new EvalFailure("judge", "inconclusive_yaml");
        candidates[name] = candidate();
      };
      if (answer.yaml?.referTo === "judge") {
        if (client.grouped) referrals.push(refer);
        else await refer();
      } else {
        candidates[name] = candidate();
      }
    } catch (error) {
      record(row, row.stage, error, client);
    }
  }
  yield "judge";
  for (const refer of referrals) {
    try { await refer(); } catch (error) { record(row, row.stage, error, client); }
  }
  for (const pair of pairs) {
    if (client.stop) break;
    if (candidates[pair[0]] && candidates[pair[1]]) {
      row.stage = "judge." + pair;
      row.comparisons[pair] = await compare(row, c, pair, candidates, client, seed);
      append("comparisons", { id: c.id, pair, ...row.comparisons[pair] });
    }
  }
  row.stage = "finished";
}

// EVL-01 B1: count cases, not retries or orders. Stop after three consecutive
// losses of the primary measurement to evaluator errors or the same provider
// failure. Product failures are measurements and never trip this guard.
function blockingFailure(row) {
  if (row.comparisons.CB.outcome !== "failure") return null;
  for (const { stage, kind, code } of row.failures) {
    if (["answer.A", "yaml.A"].includes(stage) || /^judge\..*A/.test(stage)) continue;
    if (kind === "validation" || kind === "judge" ||
        (kind === "provider" && /^(audit|judge|yaml|questions|placeholders)/.test(stage))) {
      return "persistent_evaluator_failure";
    }
    if (kind === "provider") return "persistent_provider_" + code;
  }
  return null;
}

// EVL-01: same stop rule even when a whole stage runs together. As soon as
// three CB losses are known, close the tail. Finish only the retained prefix.
async function grouped(cases, results, client, seed, append, checks, stopped) {
  const tasks = results.map((row, i) => ({
    stage: "initial", steps: runCase(cases[i], row, client, seed, append),
  }));
  let limit = stopped ? 0 : tasks.length;
  for (const stage of ["initial", "questions", "clarified", "placeholders", "audit", "answers", "judge"]) {
    for (let i = 0; i < limit; i++) {
      if (tasks[i].stage !== stage) continue;
      const next = await tasks[i].steps.next();
      tasks[i].stage = next.value;
      if (next.done) append("cases", results[i]);
      for (let j = 2; j < limit; j++) {
        const code = blockingFailure(results[j]);
        if (code && code === blockingFailure(results[j - 1]) && code === blockingFailure(results[j - 2])) {
          limit = j + 1;
          stopped = code;
          break;
        }
      }
    }
  }
  for (const [i, row] of results.entries()) {
    if (i < limit || !tasks[i].stage) continue;
    row.failures.push({ stage: row.stage, kind: "blocked", code: stopped });
    append("cases", row);
  }
  return { controls: checks, results, stopped };
}

export async function evaluate(cases, client, seed, append) {
  const results = cases.map(c => ({
    id: c.id, split: c.split, transform: baseline(c), stage: "not_started", passes: [],
    facts: provenance(c, []), answers: {}, failures: [],
    comparisons: Object.fromEntries(pairs.map(pair => [pair, { outcome: "failure" }])),
    injection: c.injection ? { kind: c.injection.kind, status: "unassessed" } : null,
  }));
  const checks = await controls(client, seed);
  append("controls", checks);
  let stopped = checks.length !== 2 || checks.some(c => !c.passed) ? "control_failure" : null;
  if (client.grouped) return grouped(cases, results, client, seed, append, checks, stopped);
  let previous = null;
  let consecutive = 0;
  for (const [index, row] of results.entries()) {
    if (!stopped && !client.stop) {
      try {
        for await (const _ of runCase(cases[index], row, client, seed, append)) { /* serial */ }
        const blocker = blockingFailure(row);
        consecutive = blocker && blocker === previous ? consecutive + 1 : 1;
        previous = blocker;
        if (blocker && consecutive >= 3) stopped = blocker;
      } catch {
        stopped = "unexpected_error";
        row.failures.push({ stage: row.stage, kind: "runner", code: stopped });
      }
    } else {
      row.failures.push({ stage: "not_started", kind: "blocked", code: client.stop?.code ?? stopped });
    }
    append("cases", row);
  }
  return { controls: checks, results, stopped: client.stop?.code ?? stopped };
}
