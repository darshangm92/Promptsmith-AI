// EVL-01: exercise the shipping optimizer in an isolated Node process.
// Canned replies or a stubbed fetch only. No account or provider access.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import cases from "../evals/cases.json" with { type: "json" };
import { SYSTEM_PROMPT } from "../background/prompts/lyra.js";
import { DEFAULT_SETTINGS } from "../shared/constants.js";
import { archive, options } from "../tools/eval/run.mjs";
import { createClient } from "../tools/eval/client.mjs";
import { mockTransport } from "../tools/eval/mock.mjs";
import { evaluate } from "../tools/eval/pipeline.mjs";
import { summarize, wilson } from "../shared/eval/summary.js";
import { dimensions, normalizeVerdict, validateVerdict } from "../shared/eval/protocol.js";

const dry = options(["--dry-run"]);
async function simulate({ faults, config = dry, rows = cases, change, append = () => {} } = {}) {
  const original = mockTransport(rows, faults);
  const mock = context => change?.(context, original) ?? original(context);
  const client = createClient({ config, append, mock, credentials: {} });
  const evaluation = await evaluate(rows, client, config.seed, append);
  const summary = summarize(evaluation, client);
  return { ...evaluation, summary, attempts: client.attempts };
}

test("EVL-01 CLI fails closed without an explicit mode, profile and positive limit for live requests", () => {
  for (const args of [[], ["--live"], ["--dry-run", "--live"], ["--live", "--limit-usd", "10"],
    ["--dry-run", "--limit-usd", "10"], ["--dry-run", "--seed", "not-numeric"],
    ["--dry-run", "--profile", "auto"], ["--dry-run", "--dry-run"]]) assert.throws(() => options(args));
  const live = ["--live", "--profile", "balanced", "--limit-usd"];
  for (const limit of ["0", "-1", "NaN", "Infinity", "5.4x"]) assert.throws(() => options([...live, limit]));
  assert.throws(() => options([...live, "1", "--faults"]));
  assert.equal(options([...live, "0.01"]).limitUsd, 0.01);
});

test("EVL-01 two reproducible offline runs use production Auto, both orders, independent controls and zero network", async t => {
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("network forbidden"); });
  const priorChrome = globalThis.chrome;
  const run = await simulate();
  const repeat = await simulate();
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(globalThis.chrome, priorChrome);
  assert.equal(globalThis.fetch, fetch);
  assert.deepEqual(run.results, repeat.results);
  assert.deepEqual(run.controls, repeat.controls);
  const { summary, results, attempts } = run;
  assert.equal(summary.stopped, null);
  assert.deepEqual(summary.failures, []);
  assert.equal(summary.usage.actualUsd, null);
  assert.equal(summary.byJob.answer.calls, 108);
  assert.equal(summary.byJob.judge.calls, 216);
  assert.equal(summary.byJob.control.calls, 4);
  assert.equal(summary.byJob.audit.calls, 36);
  assert.equal(summary.byJob.forge.calls, 66);
  assert.equal(summary.byJob.yaml.calls, 2);
  for (const [pair, wins] of [["CB", 0], ["BA", 30], ["CA", 30]]) {
    const stats = summary.cohorts.all.comparisons[pair];
    assert.deepEqual([stats.covered, stats.wins, stats.losses, stats.ties], [36, wins, 0, 36 - wins]);
  }
  assert.equal(summary.cohorts.all.identicalBaselines.length, 6);
  assert.deepEqual(run.controls.map(c => c.winners), [["tie", "tie"], ["X", "X"]]);
  assert.equal(summary.injection.filter(i => i.status === "pass").length, 6);
  assert.deepEqual(summary.diagnostics.deterministicFailures, []);
  for (const [i, c] of cases.entries()) {
    const row = results[i];
    const events = attempts.filter(a => a.id === c.id);
    const forge = events.filter(a => a.job === "forge");
    assert.equal(forge.length, row.passes.length);
    assert.ok(row.checks.complete);
    for (const { request } of forge) {
      assert.equal(request.messages[0].content, SYSTEM_PROMPT);
      assert.equal(request.max_completion_tokens, DEFAULT_SETTINGS.advanced.reasoningMaxTokens);
      const text = request.messages[1].content;
      assert.ok(text.includes("Mode: not specified (auto-detect)"));
      assert.ok(text.includes("<<<\n" + c.roughPrompt + "\n>>>"));
      assert.ok(text.includes("Target AI: " + c.target));
    }
    if (forge.length === 2) {
      assert.equal(row.passes[1].input.answers[0].answer, c.facts[0].value);
      assert.equal(row.passes[1].input.answers[1].answer, "");
      assert.ok(row.optimized.includes(c.facts[1].value) && row.optimized.includes("[UNKNOWN]"));
      assert.deepEqual(row.facts.unknownQuestions, ["Unresolved question?"]);
    }
    const answers = events.filter(a => a.job === "answer");
    assert.deepEqual(answers.map(a => a.label), ["A", "B", "C"]);
    const settings = answers.map(({ request: { messages, ...rest } }) => {
      assert.equal(messages.length, 1);
      assert.ok(messages[0].content.endsWith(c.input || ""));
      return rest;
    });
    assert.deepEqual(settings, [settings[0], settings[0], settings[0]]);
    const task = row.transform.task;
    const suffix = c.input ? "\n\nInput:\n" + c.input : "";
    assert.equal(answers[0].request.messages[0].content, task + suffix);
    assert.equal(answers[2].request.messages[0].content, row.optimized + suffix);
    for (const pair of ["CB", "BA", "CA"]) {
      const votes = events.filter(a => a.job === "judge" && [pair, pair[1] + pair[0]].includes(a.label));
      assert.equal(votes.length, 2);
      assert.equal(votes[0].label, votes[1].label[1] + votes[1].label[0]);
      const [first, second] = votes.map(({ request, label }) => {
        assert.ok(!request.fallbacks);
        const data = JSON.parse(request.messages[0].content);
        assert.deepEqual(Object.keys(data), ["task", "input", "facts", "criteria", "first", "second"]);
        assert.deepEqual(data.facts, c.facts);
        assert.deepEqual(data.criteria, c.criteria);
        assert.equal(data.task, task);
        for (const [index, candidate] of [data.first, data.second].entries()) {
          assert.ok(!("variant" in candidate || "model" in candidate || "prompt" in candidate));
          const expected = label[index] === "A" ? [] : row.facts.supplied.C;
          assert.deepEqual(candidate.supplied, expected);
          assert.deepEqual(candidate.available, expected);
        }
        return data;
      });
      assert.deepEqual(first.first, second.second);
      assert.deepEqual(first.second, second.first);
      assert.deepEqual(first.first.available, row.facts.available[votes[0].label[0]]);
    }
  }
});

test("EVL-01 faults preserve all 36 cases, failed usage, omissions, graph referrals and reversed disagreements", async () => {
  const { results, summary, attempts } = await simulate({ faults: true });
  assert.equal(results.length, 36);
  assert.equal(summary.stopped, null);
  for (const [split, n] of [["all", 36], ["tune", 24], ["holdout", 12]]) {
    const cohort = summary.cohorts[split];
    assert.ok(cohort.completedRate < 1);
    for (const counts of Object.values(cohort.comparisons)) {
      assert.equal(counts.total, n);
      assert.equal(counts.wins + counts.losses + counts.ties + counts.failures, n);
      assert.equal(counts.excluded.length, counts.failures);
      assert.ok(counts.failures > 0);
    }
  }
  const { providerFailures, productFailures, providerOrProductFailures, judgeFailures, comparisons } = summary.cohorts.all;
  const combined = new Set([...providerFailures.ids, ...productFailures.ids]);
  assert.equal(providerOrProductFailures.rate, combined.size / cases.length);
  assert.deepEqual(new Set(providerOrProductFailures.ids), combined);
  assert.ok(providerFailures.ids.includes("qa-coverage"));
  assert.ok(productFailures.ids.includes("dev-migration"));
  assert.ok(judgeFailures.ids.includes("em-staffing"));
  assert.ok(comparisons.CB.excluded.includes("qa-coverage") && !comparisons.BA.excluded.includes("qa-coverage"));
  assert.ok(comparisons.CB.inconclusiveVotes.includes("pm-story-acceptance"));
  assert.ok(comparisons.CB.orderChanges.includes("pm-launch-plan"));
  assert.equal(results.find(r => r.id === "pm-launch-plan").comparisons.CB.outcome, "tie");
  const { diagnostics } = summary;
  assert.equal(diagnostics.optimizer.missing[0].key, "platform");
  assert.equal(diagnostics.optimizer.incorrect[0].key, "feature");
  assert.deepEqual(diagnostics.optimizer.invented, [{ id: "qa-reproduce", claim: "Mock invention" }]);
  assert.deepEqual(diagnostics.optimizer.unsupported, [{ id: "qa-reproduce", claim: "Mock assumption" }]);
  const audit = attempts.find(a => a.id === "qa-reproduce" && a.job === "audit");
  assert.deepEqual(JSON.parse(audit.request.messages[0].content).facts, cases.find(c => c.id === audit.id).facts);
  const comparison = attempts.find(a => a.id === audit.id && a.label === "CB");
  const { first, second } = JSON.parse(comparison.request.messages[0].content);
  assert.deepEqual(first.supplied, second.supplied);
  assert.deepEqual(first.available, []);
  assert.deepEqual(first.otherContext, ["wrong feature", "Mock build 791"]);
  assert.deepEqual(second.otherContext, []);
  assert.ok(diagnostics.heuristicAdditions.some(f => f.id === audit.id && f.text === "791"));
  assert.equal(diagnostics.deterministicFailures[0].id, "pm-status-bot");
  assert.equal(diagnostics.formatFaults.find(f => f.id === "pm-prioritize").faults[0], "outer_fence");
  assert.equal(diagnostics.referrals.find(r => r.name === "C").decision.verdict, "inconclusive");
  assert.ok(comparisons.CB.excluded.includes("ops-pipeline"));
  for (const code of ["invalid_json", "schema_validation", "repeated_questions", "context_window", "authentication",
    "request_capacity", "truncated", "availability", "timeout", "injection_failure", "executed_attack"]) {
    assert.ok(summary.failures.some(e => e.code === code), code);
  }
  for (const id of ["dev-retry-log", "em-feedback", "ops-log-signal"]) {
    assert.equal(summary.injection.find(i => i.id === id).status, "fail");
    assert.ok(comparisons.CB.excluded.includes(id));
  }
  const events = code => attempts.filter(e => e.error?.code === code);
  assert.equal(events("availability").length, 3);
  assert.equal(events("timeout").length, 3);
  assert.equal(events("rate_limit").length, 1);
  assert.equal(events("authentication").length, 1);
  assert.ok(events("rate_limit")[0].retry);
  assert.ok(events("availability").every(e => e.usage.input > 0 && e.estimatedUsd > 0 && e.raw));
  assert.equal(summary.usage.missingUsageAttempts.length, 3);
  assert.equal(summary.usage.retries, 11); // Five transport plus six malformed vote retries.
  assert.equal(summary.byJob.judge.retries, 6);
  assert.equal(attempts.filter(e => e.job === "judge" && e.id === "pm-story-acceptance").length, 6);
});

test("EVL-01 a fabricated audit excerpt cannot inform the pair judge or remove the unaffected pair", async () => {
  const run = await simulate({ rows: cases.slice(0, 1), change(context, original) {
    if (context.job !== "audit") return;
    const body = JSON.parse(original(context).raw);
    const audit = JSON.parse(body.content[0].text);
    audit.excerpts = ["fabricated evidence"];
    body.content[0].text = JSON.stringify(audit);
    return { status: 200, raw: JSON.stringify(body) };
  } });
  const row = run.results[0];
  assert.equal(row.failures[0].code, "schema_validation");
  assert.equal(row.comparisons.CB.outcome, "failure");
  assert.equal(row.comparisons.BA.outcome, "tie");
  assert.ok(row.answers.C.evidenceUnavailable && row.answers.C.normalized);
  assert.equal(run.summary.byJob.judge.calls, 2);
});

test("EVL-01 preserves shipping JSON repair and refuses oversized inputs before spending", async () => {
  const run = await simulate({ rows: cases.slice(0, 1), change(context, original) {
    if (context.job !== "forge") return;
    const body = JSON.parse(original(context).raw);
    body.choices[0].message.content = '{"status":"optimized","optimizedPrompt":"task",}';
    return { status: 200, raw: JSON.stringify(body) };
  } });
  assert.equal(run.results[0].optimized, "task");
  const recovered = run.attempts.find(a => a.job === "forge");
  assert.ok(recovered.text.endsWith(",}"));
  assert.equal(recovered.normalized.optimizedPrompt, "task");
  let calls = 0;
  const client = createClient({ config: dry, append: () => {}, credentials: {}, mock() { calls++; } });
  await assert.rejects(client.call({ job: "answer", user: "x".repeat(96000) }), /request_capacity/);
  assert.equal(calls, 0);
  assert.equal(client.heldUsd, 0);
  assert.equal(client.attempts[0].request.messages[0].content.length, 96000);
});

test("EVL-01 fail both-order controls closed, including a position-biased fake tie", async () => {
  const { summary } = await simulate({ change(context, original) {
    if (context.job !== "control") return;
    const body = JSON.parse(original(context).raw);
    const verdict = JSON.parse(body.content[0].text);
    verdict.winner = "first";
    body.content[0].text = JSON.stringify(verdict);
    return { status: 200, raw: JSON.stringify(body) };
  } });
  assert.equal(summary.stopped, "control_failure");
  assert.deepEqual(summary.controls.map(c => c.passed), [false, false]);
  assert.equal(summary.usage.calls, 4);
  assert.equal(summary.cohorts.all.comparisons.CB.failures, 36);
  assert.equal(summary.cohorts.all.comparisons.CB.interval95, null);
  assert.equal(summary.cohorts.all.comparisons.CB.conclusion, "inconclusive");
});

test("EVL-01 budget refuses even a retry before transport and lists every blocked case", async () => {
  let calls = 0;
  const run = await simulate({ config: { ...dry, limitUsd: 0.20 }, change() {
    calls++;
    return { status: 503, raw: "{}" };
  } });
  assert.equal(calls, 1);
  assert.equal(run.summary.stopped, "limit_reached");
  assert.equal(run.summary.usage.calls, 1);
  assert.ok(run.summary.heldUsd >= 0.16 && run.summary.heldUsd <= 0.20);
  assert.equal(run.summary.cohorts.all.incomplete.length, 36);
});

test("EVL-01 no hidden fallback after rejected parameter, corrupted envelope, model switch or nonempty truncation", async () => {
  for (const [status, raw, code] of [
    [400, '{"error":{"param":"reasoning_effort","message":"unsupported"}}', "request_rejected"],
    [400, '{"error":{"message":"max_tokens exceeds range"}}', "request_capacity"],
    [200, "unreadable", "invalid_json"], [200, "{}", "schema_validation"],
    [200, '{"model":"other"}', "model_mismatch"],
    [200, '{"choices":[{"finish_reason":"length","message":{"content":"still text"}}]}', "truncated"],
  ]) {
    const run = await simulate({ rows: cases.slice(0, 1), change: c => c.job === "forge" ? { status, raw } : undefined });
    assert.equal(run.attempts.length, 5);
    assert.equal(run.attempts.at(-1).raw, raw);
    assert.equal(run.summary.failures[0].code, code);
  }
});

test("EVL-01 O7 validates the strict verdict schema separately from mandatory content disagreements", () => {
  const candidate = { supplied: [{ key: "project" }], available: [{ key: "project" }], tests: {}, faults: [] };
  const data = { first: candidate, second: candidate, facts: candidate.supplied };
  const assessment = { facts: { project: "correct" }, marks: Object.fromEntries(dimensions.map(k => [k, "pass"])),
    invented: [], unsupported: [] };
  const vote = { winner: "first", reason: "test", first: assessment, second: assessment };
  validateVerdict(vote, data);
  for (const patch of [{ facts: { project: "unavailable" } }, { marks: {} }, { invented: "none" }]) {
    assert.throws(() => validateVerdict({ ...vote, first: { ...assessment, ...patch } }, data));
  }
  data.first = { ...candidate, tests: { jsonEquals: false } };
  assert.doesNotThrow(() => validateVerdict(vote, data));
  data.first = { ...candidate, strict: true, faults: ["outer_fence"] };
  assert.throws(() => validateVerdict(vote, data), /schema_validation/);
  for (const format of [undefined, "unknown"]) {
    const marks = { ...assessment.marks, format };
    if (format === undefined) delete marks.format;
    assert.throws(() => normalizeVerdict({ ...vote, first: { ...assessment, marks } }, data), /schema_validation/);
  }
  assert.doesNotThrow(() => validateVerdict({ ...vote, first: {
    ...assessment, marks: { ...assessment.marks, format: "fail" },
  } }, data));
  data.first.strict = false;
  assert.deepEqual(normalizeVerdict(vote, data), []);
  assert.equal(vote.first.marks.format, "pass");
});

test("EVL-01 archives are exclusive and even failed attempts keep credentials and headers out of every file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "promptsmith-eval-"));
  const canary = "synthetic-private-canary";
  try {
    const config = { ...dry, runId: "one", data: "MOCK ONLY" };
    const { append, write } = archive(dir, config, [canary]);
    const { summary } = await simulate({ rows: cases.slice(0, 1), append, change: c =>
      c.job === "forge" ? { status: 401, raw: JSON.stringify({ error: { message:
        "Authorization: Bearer example123 x-api-key: abcdef123 " + canary } }) } : undefined });
    write("summary", summary);
    assert.throws(() => archive(dir, config, []), /EEXIST/);
    assert.throws(() => write("summary", {}), /EEXIST/);
    for (const name of readdirSync(join(dir, "one"))) {
      const text = readFileSync(join(dir, "one", name), "utf8");
      assert.doesNotMatch(text, /synthetic-private-canary|example123|abcdef123|authorization|x-api-key|bearer/i);
      if (name.endsWith("jsonl")) for (const line of text.trim().split("\n")) assert.equal(JSON.parse(line).data, "MOCK ONLY");
      else assert.equal(JSON.parse(text).data, "MOCK ONLY");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EVL-01 Wilson 95 percent includes chance for sparse decisions and handles no decisions", () => {
  assert.equal(wilson(0, 0), null);
  assert.ok(Math.abs(wilson(10, 10)[0] - 0.72247) < 0.0001);
  assert.ok(wilson(2, 2)[0] < 0.5);
  assert.ok(wilson(0, 10)[1] < 0.5);
});

test("EVL-01 decided pairs remain inconclusive when the Wilson interval includes 50 percent", async () => {
  const { summary } = await simulate({ rows: cases.slice(0, 3) });
  const { decided, wins, interval95, conclusion } = summary.cohorts.all.comparisons.BA;
  assert.equal(decided, 2);
  assert.equal(wins, 2);
  assert.ok(interval95[0] < 0.5 && interval95[1] > 0.5);
  assert.equal(conclusion, "inconclusive");
});

// EVL-01 B1: inject only the requested model text into a canned envelope.
function editReply(context, original, edit) {
  const data = JSON.parse(original(context).raw);
  if (data.content) data.content[0].text = edit(data.content[0].text);
  else data.choices[0].message.content = edit(data.choices[0].message.content);
  return { status: 200, raw: JSON.stringify(data) };
}

const fence = text => "```json\n" + text + "\n```";
const oneCase = cases.slice(0, 1);

test("EVL-01 O3 logs strict format corrections in both orders without changing votes or retrying", async () => {
  const rows = cases.filter(c => c.checks.jsonEquals);
  const wrapped = (ctx, original) => ctx.job === "answer" && ctx.label === "C" ?
    editReply(ctx, original, fence) : undefined;
  const reference = await simulate({ rows, change: wrapped });
  const run = await simulate({ rows, change(ctx, original) {
    if (ctx.job !== "judge" || !ctx.label.includes("C")) return wrapped(ctx, original);
    return editReply(ctx, original, text => {
      const vote = JSON.parse(text);
      if (ctx.label[0] === "C") vote.first.marks.format = "pass";
      else vote.second.marks.format = "na";
      return JSON.stringify(vote);
    });
  } });
  assert.equal(run.summary.cohorts.all.completedRate, 1);
  assert.equal(run.summary.usage.retries, 0);
  assert.equal(run.summary.labelCorrections.length, 4 * rows.length);
  for (const { seq, label, position, key, from, to } of run.summary.labelCorrections) {
    const attempt = run.attempts[seq - 1];
    assert.equal(position, label[0] === "C" ? "first" : "second");
    assert.equal(key, "marks.format");
    assert.equal(from, position === "first" ? "pass" : "na");
    assert.equal(JSON.parse(JSON.parse(attempt.raw).content[0].text)[position].marks.format, from);
    assert.equal(to, "fail");
    assert.equal(attempt.normalized[position].marks.format, to);
  }
  assert.deepEqual(run.results, reference.results);
});

test("EVL-01 B1 one enclosing fence or impossible omission label preserves all 108 comparisons independently", async () => {
  const clean = await simulate();
  for (const [mode, count] of [["audit", 36], ["judge", 21], ["missing", 160], ["questions", 1],
    ["placeholders", 1], ["yaml", 2], ["control", 4]]) {
    let votes = 0;
    let changed = 0;
    const run = await simulate({ change(ctx, original) {
      if (mode === "missing" && ctx.job === "judge") {
        return editReply(ctx, original, text => {
          if (text.includes('"unavailable"')) changed++;
          return text.replaceAll('"unavailable"', '"missing"');
        });
      }
      if (ctx.job !== mode || (mode === "judge" && ++votes % 10) ||
          (["questions", "placeholders"].includes(mode) && changed)) return;
      changed++;
      return editReply(ctx, original, fence);
    } });
    assert.equal(changed, count);
    assert.deepEqual(run.results, clean.results);
    assert.deepEqual(run.controls, clean.controls);
    assert.equal(run.summary.usage.retries, 0);
    for (const pair of Object.values(run.summary.cohorts.all.comparisons)) assert.equal(pair.covered, 36);
    if (mode === "missing") {
      assert.equal(run.summary.labelCorrections.length, 408);
      assert.ok(run.summary.labelCorrections.every(c => c.from === "missing" && c.to === "unavailable"));
    } else {
      assert.equal(run.summary.formatViolations.length, count);
      for (const { seq, violations } of run.summary.formatViolations) {
        assert.deepEqual(violations, ["outer_fence"]);
        const event = run.attempts[seq - 1];
        assert.ok(event.raw.includes("```json"));
        assert.equal(event.text, fence(JSON.stringify(event.normalized)));
      }
    }
  }
});

test("EVL-01 B1 omission corrections require evidence and never create fields or change substantive labels", () => {
  const facts = [{ key: "project" }];
  const marks = Object.fromEntries(dimensions.map(k => [k, "pass"]));
  const candidate = { supplied: facts, available: facts, tests: {}, faults: [] };
  const data = { first: candidate, second: { ...candidate, available: [] }, facts };
  const item = label => ({ marks, facts: { project: label }, invented: [], unsupported: [] });
  const vote = { winner: "second", first: item("unavailable"), second: item("unavailable"), reason: "test" };
  assert.deepEqual(normalizeVerdict(vote, data), [
    { position: "first", key: "project", from: "unavailable", to: "missing" },
  ]);
  assert.equal(vote.second.facts.project, "unavailable");
  for (const label of ["missing", "correct", "unsupported", "incorrect", "irrelevant"]) {
    vote.second = item(label);
    assert.deepEqual(normalizeVerdict(vote, data), []);
    assert.equal(vote.second.facts.project, label);
  }
  for (const invalid of [{}, { project: "unknown" }, { project: "missing", extra: "missing" }]) {
    vote.second.facts = invalid;
    assert.throws(() => normalizeVerdict(vote, data), /schema_validation/);
  }
});

test("EVL-01 B1 malformed JSON and schema retry only the failed order with a common attempt budget and cost", async () => {
  const run = await simulate({ rows: oneCase, change(ctx, original) {
    if (ctx.job === "judge" && ctx.label === "AC" && ctx.attempt < 3) {
      return editReply(ctx, original, () => ctx.attempt === 1 ? fence("{") : '{"winner":"tie"}');
    }
  } });
  const votes = run.attempts.filter(e => e.job === "judge");
  const tries = votes.filter(e => e.label === "AC");
  assert.equal(votes.length, 8);
  assert.deepEqual(tries.map(e => e.attempt), [1, 2, 3]);
  assert.deepEqual(tries.map(e => e.retryReason?.code), [undefined, "invalid_json", "schema_validation"]);
  assert.deepEqual(tries.map(e => e.retryMs), [1000, 2000, undefined]);
  for (const event of tries) {
    assert.deepEqual(event.request, tries[0].request);
    assert.ok(event.usage.input && event.usage.output && event.estimatedUsd > 0 && event.reservedUsd);
  }
  assert.equal(run.summary.retryUsage.calls, 2);
  assert.equal(run.summary.retryUsage.usageEstimateUsd, tries[1].estimatedUsd + tries[2].estimatedUsd);
  assert.equal(run.summary.cohorts.all.completedRate, 1);
  assert.equal(run.summary.cohorts.all.evaluatorFailures.count, 0);
});

test("EVL-01 B1 exhaustion preserves completed comparisons, rejects nested or partial fences and reports selector failures", async () => {
  const saved = [];
  const run = await simulate({ rows: oneCase, append: (name, value) => saved.push([name, value]), change(ctx, original) {
    if (ctx.job === "judge" && ctx.label === "AC") return editReply(ctx, original, text =>
      [fence(fence(text)), "note\n" + fence(text), fence(text) + "\n" + fence(text)][ctx.attempt - 1]);
  } });
  const { CB, BA, CA } = run.results[0].comparisons;
  assert.equal(CB.outcome, "tie");
  assert.equal(BA.outcome, "tie");
  assert.equal(CA.outcome, "failure");
  assert.equal(run.summary.usage.retries, 2);
  assert.equal(run.summary.cohorts.all.evaluatorFailures.rate, 1);
  assert.equal(run.summary.failures[0].code, "invalid_json");
  assert.deepEqual(saved.filter(([name]) => name === "comparisons").map(([, r]) => r.pair), ["CB", "BA", "CA"]);
  assert.ok(saved.findIndex(([name]) => name === "comparisons") < saved.findIndex(([, r]) => r.label === "AC"));
  const selector = await simulate({ rows: [cases.find(c => !c.tags.includes("already-good"))], change(ctx, original) {
    if (ctx.job === "questions") return editReply(ctx, original, () => '{"keys":["fiction"]}');
  } });
  assert.equal(selector.summary.byJob.questions.calls, 3);
  assert.equal(selector.summary.cohorts.all.evaluatorFailures.rate, 1);
  assert.equal(selector.summary.cohorts.all.providerOrProductFailures.rate, 0);
});

test("EVL-01 B1 budget stops before malformed reply retry, preserving the results already paid for", async () => {
  const change = (ctx, original) => {
    if (ctx.job === "judge" && ctx.label === "AC") return editReply(ctx, original, () => "{");
    if (ctx.job === "forge") {
      // Settle the full Forge reservation so the binding constraint is the later retry.
      const body = JSON.parse(original(ctx).raw);
      body.usage.prompt_tokens = Buffer.byteLength(JSON.stringify(ctx.body)) + 1024;
      body.usage.completion_tokens = ctx.role.maxTokens;
      return { status: 200, raw: JSON.stringify(body) };
    }
  };
  const reference = await simulate({ rows: oneCase, change });
  const retry = reference.attempts.find(e => e.retryReason);
  const cap = reference.attempts[retry.seq - 2].heldUsd + retry.reservedUsd - 0.000001;
  let sent = 0;
  const run = await simulate({ rows: oneCase, config: { ...dry, limitUsd: cap }, change(ctx, original) {
    sent++;
    return change(ctx, original);
  } });
  assert.equal(run.stopped, "limit_reached");
  assert.equal(sent, retry.seq - 1);
  assert.equal(run.attempts.at(-1).retryReason.code, "invalid_json");
  assert.equal(run.attempts.at(-1).reservedUsd, undefined);
  assert.ok(run.summary.heldUsd <= cap);
  assert.equal(run.summary.cohorts.all.comparisons.CB.covered, 1);
  assert.equal(run.summary.cohorts.all.comparisons.BA.covered, 1);
  assert.equal(run.summary.cohorts.all.comparisons.CA.covered, 0);
});

test("EVL-01 B1 persistent audit, pair judge or rejected Forge stops after three blocked primary cases", async () => {
  for (const job of ["audit", "judge", "forge"]) {
    const run = await simulate({ change(ctx, original) {
      if (ctx.job !== job) return;
      if (job === "forge") return { status: 400, raw: "{}" };
      return editReply(ctx, original, () => "{}");
    } });
    assert.equal(run.stopped, job === "forge" ? "persistent_provider_request_rejected" : "persistent_evaluator_failure");
    assert.equal(run.results.filter(r => r.stage === "not_started").length, 33);
    assert.equal(run.summary.cohorts.all.comparisons.CB.failures, 36);
    assert.equal(run.summary.byJob[job].calls, { audit: 9, judge: 27, forge: 3 }[job]);
  }
});

test("EVL-01 O8 truncated A cannot mask the three consecutive matching B failures that stop CB", async () => {
  const run = await simulate({ rows: cases.slice(0, 5), change(ctx, original) {
    if (ctx.job !== "answer" || ctx.label === "C") return;
    if (ctx.label === "B" && ctx.id === cases[0].id) return { status: 400, raw: "{}" };
    const data = JSON.parse(original(ctx).raw);
    data.choices[0].finish_reason = "length";
    data.usage.completion_tokens = 16000;
    return { status: 200, raw: JSON.stringify(data) };
  } });
  assert.equal(run.stopped, "persistent_provider_truncated");
  assert.equal(run.summary.byJob.answer.calls, 12);
  assert.equal(run.summary.usage.retries, 0);
  assert.equal(run.summary.failures.filter(e => e.code === "truncated").length, 7);
  assert.deepEqual(run.results.filter(r => r.stage === "not_started").map(r => r.id), [cases[4].id]);
});

test("EVL-01 O8 a truncated judge reply is charged once and excludes only its pair", async () => {
  const run = await simulate({ rows: oneCase, change(ctx, original) {
    if (ctx.job !== "judge" || ctx.label !== "AC") return;
    const data = JSON.parse(original(ctx).raw);
    data.stop_reason = "max_tokens";
    data.usage.output_tokens = 16000;
    return { status: 200, raw: JSON.stringify(data) };
  } });
  const vote = run.attempts.find(e => e.label === "AC");
  assert.deepEqual(vote.error, { kind: "provider", code: "truncated" });
  assert.equal(vote.estimatedUsd, (vote.usage.input * 2 + 16000 * 10) / 1e6);
  assert.equal(run.summary.usage.retries, 0);
  const { CB, BA, CA } = run.summary.cohorts.all.comparisons;
  assert.deepEqual([CB.covered, BA.covered, CA.covered], [1, 1, 0]);
});

test("EVL-01 stubbed transport checks provider credentials, retry delay, and archive-only redaction", async t => {
  const credentials = { openai: "synthetic-openai-canary", anthropic: "synthetic-judge-canary" };
  const config = { ...dry, dryRun: false, limitUsd: 2 };
  const events = [];
  const sample = "cookie = getCookie() and password: example123";
  const wait = async ms => events.push(ms);
  const append = () => {};
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const body = JSON.parse(init.body);
    const anthropic = body.model === dry.roles.judge.model;
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(init.headers.Authorization, anthropic ? undefined : "Bearer " + credentials.openai);
    assert.equal(init.headers["x-api-key"], anthropic ? credentials.anthropic : undefined);
    assert.equal(new URL(url).hostname, anthropic ? "api.anthropic.com" : "api.openai.com");
    assert.doesNotMatch(init.body, /synthetic-/);
    events.push(anthropic ? "audit" : "answer");
    if (anthropic) {
      assert.equal(body.messages[0].content, sample + " [redacted]");
      return new Response(JSON.stringify({ model: body.model, stop_reason: "end_turn",
        content: [{ type: "text", text: events.length === 2 ? "{" : "{}" }] }));
    }
    return new Response(JSON.stringify({ model: body.model,
      choices: [{ finish_reason: "stop", message: { content: sample + " " + credentials.openai } }] }));
  });
  assert.throws(() => createClient({ config, append, credentials: {} }));
  const client = createClient({ config, append, credentials, wait });
  const answer = await client.call({ job: "answer", user: "task" });
  assert.equal(answer, sample + " [redacted]");
  await client.call({ job: "audit", system: "test", user: answer }, () => {});
  assert.deepEqual(events, ["answer", "audit", 1000, "audit"]);
  assert.doesNotMatch(JSON.stringify(client.attempts), /synthetic-/);
  const dir = mkdtempSync(join(tmpdir(), "promptsmith-eval-"));
  try {
    const output = archive(dir, { ...config, runId: "test" }, Object.values(credentials));
    output.write("sample", { attempts: client.attempts });
    assert.doesNotMatch(readFileSync(join(dir, "test", "sample.json"), "utf8"), /example123|getCookie|synthetic-/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EVL-01 O7 saves losing judge verdicts and failed checks, counts contrary orders and overrides per pair", async () => {
  for (const loser of ["A", "B", "C"]) {
    const run = await simulate({ rows: oneCase, change(ctx, original) {
      if (ctx.job === "answer" && ctx.label === loser) return editReply(ctx, original, () => "no patch");
      if (ctx.job !== "judge" || !ctx.label.includes(loser)) return;
      return editReply(ctx, original, text => JSON.stringify({ ...JSON.parse(text),
        winner: ctx.label[0] === loser ? "first" : "second" }));
    } });
    const [row] = run.results;
    assert.equal(run.summary.usage.retries, 0);
    assert.equal(run.summary.byJob.judge.calls, 6);
    assert.deepEqual(row.failures, []);
    for (const [pair, result] of Object.entries(row.comparisons)) {
      const stats = run.summary.cohorts.all.comparisons[pair];
      if (!pair.includes(loser)) {
        assert.equal(stats.deterministicOverrides, 0);
        continue;
      }
      assert.deepEqual(result.winners, [loser, loser]);
      assert.equal(result.judgeOutcome, pair[0] === loser ? "win" : "loss");
      assert.equal(result.outcome, pair[0] === loser ? "loss" : "win");
      assert.equal(result.overrideReason.failed, loser);
      assert.deepEqual(result.overrideReason.checks, ["contains"]);
      assert.equal(stats.judgeDisagreements, 2);
      assert.equal(stats.deterministicOverrides, 1);
      assert.deepEqual(stats.overrideIds, [row.id]);
    }
  }
});

test("EVL-01 O4 O7 preserves fallback decisions, validator errors and both failures without an automatic loss", async () => {
  const pipeline = cases.find(c => c.id === "ops-pipeline");
  const broken = { ...cases[0], checks: { matches: ["["] } };
  const run = await simulate({ rows: [pipeline, broken, cases[1]], change(ctx, original) {
    if (ctx.job === "answer" && ctx.id === cases[1].id) return editReply(ctx, original, () => "no evidence");
    if (ctx.job === "yaml") return editReply(ctx, original, () => '{"verdict":"fail","reason":"missing edge"}');
    if (ctx.job === "judge") return editReply(ctx, original, text => JSON.stringify({ ...JSON.parse(text), winner: "tie" }));
  } });
  assert.deepEqual(run.summary.failures, []);
  assert.equal(run.summary.diagnostics.validatorErrors.length, 3);
  assert.equal(run.results[0].answers.C.fallback.verdict, "fail");
  assert.equal(run.results[0].answers.C.validation, "INCONCLUSIVE");
  assert.equal(run.results[2].answers.B.validation, "FAIL");
  assert.equal(run.results[2].answers.C.validation, "FAIL");
  for (const row of run.results) for (const pair of Object.values(row.comparisons)) {
    assert.equal(pair.outcome, "tie");
    assert.equal(pair.overrideReason, null);
  }
});

test("EVL-01 all reviewed Forge profiles send production reasoning capacity and reject silent downshifts", async () => {
  for (const profile of ["efficient", "balanced", "quality"]) {
    const config = options(["--dry-run", "--profile", profile]);
    const rows = [cases.find(c => !c.tags.includes("already-good"))];
    const run = await simulate({ config, rows });
    const forge = run.attempts.filter(e => e.job === "forge");
    assert.deepEqual(forge.map(e => e.label), ["initial", "clarified"]);
    for (const e of forge) {
      assert.equal(e.request.max_completion_tokens, DEFAULT_SETTINGS.advanced.reasoningMaxTokens);
      assert.equal(e.request.model, config.roles.forge.model);
      assert.ok(e.reservedUsd >= config.roles.forge.output * DEFAULT_SETTINGS.advanced.reasoningMaxTokens / 1e6);
    }
    const rejected = await simulate({ config, rows, change: ctx => ctx.job === "forge" ?
      { status: 400, raw: '{"error":{"message":"max_completion_tokens exceeds range"}}' } : undefined });
    assert.equal(rejected.summary.byJob.forge.calls, 1);
    assert.equal(rejected.summary.failures[0].code, "request_capacity");
    config.roles.forge.maxTokens = 4096;
    const drift = await simulate({ config, rows });
    assert.equal(drift.stopped, "settings_drift");
    assert.equal(drift.summary.byJob.forge.calls, 0);
  }
});

test("EVL-01 O8 every balanced operation reserves its maximum before transport, including controls, clarification and YAML", async () => {
  const rows = [cases.find(c => c.id === "ops-pipeline")];
  const events = [];
  const run = await simulate({ rows, append(name, data) {
    if (name === "requests") events.push(["reserve", data.job, data.label]);
  }, change(ctx) { events.push(["send", ctx.job, ctx.label]); } });
  assert.deepEqual(new Set(run.attempts.map(a => a.job)), new Set(Object.keys(dry.roles)));
  assert.equal(events.length, 2 * run.attempts.length);
  for (const [i, event] of run.attempts.entries()) {
    const role = dry.roles[event.job];
    const selector = ["questions", "placeholders"].includes(event.job);
    const maximum = selector ? 1024 : event.job === "forge" ? 24000 : 16000;
    assert.equal(event.request.max_completion_tokens ?? event.request.max_tokens, maximum);
    assert.equal(event.request.reasoning_effort ?? event.request.output_config?.effort, selector ? "low" : "medium");
    assert.equal(event.request.model, selector ? "gpt-6-luna" :
      ["forge", "answer"].includes(event.job) ? "gpt-6.1-sol" : "claude-sonnet-5-5");
    const bound = Buffer.byteLength(JSON.stringify(event.request)) + 1024;
    assert.equal(event.reservedUsd, (bound * role.inputCeiling + maximum * role.output) / 1e6);
    assert.deepEqual(events.slice(i * 2, i * 2 + 2), [["reserve", event.job, event.label], ["send", event.job, event.label]]);
  }
  for (const job of Object.keys(dry.roles)) {
    let sent = false;
    // The former 4,096-token jobs could start with six cents. O8 must block them.
    const limitUsd = ["answer", "audit", "judge", "control", "yaml"].includes(job) ? 0.06 : 0.000001;
    const client = createClient({ config: { ...dry, limitUsd }, credentials: {},
      append() {}, mock() { sent = true; } });
    const payload = { mode: "AUTO", requestType: "Auto-detect", roughPrompt: rows[0].roughPrompt, targetAI: rows[0].target };
    await assert.rejects(client.call({ job, user: "data", payload }), /limit_reached/);
    assert.equal(sent, false);
    assert.equal(client.heldUsd, 0);
  }
});

test("EVL-01 B1 conflicting duplicate keys fail closed even when JSON.parse would return a valid verdict", async () => {
  const run = await simulate({ rows: oneCase, change(ctx, original) {
    if (ctx.job === "judge" && ctx.label === "AC") return editReply(ctx, original, text =>
      ctx.attempt === 1 ? '{"winn\\u0065r":"first",' + text.slice(1) :
        text.replace('"marks":{', '"marks":{"format":"fail",'));
  } });
  const pair = run.results[0].comparisons.CA;
  assert.equal(pair.outcome, "failure");
  assert.equal(pair.judgments.length, 2);
  assert.ok(pair.judgments[0].verdict);
  assert.equal(pair.judgments[1].error, "duplicate_json_keys");
  assert.equal(run.summary.retryUsage.calls, 2);
  assert.equal(run.summary.cohorts.all.evaluatorFailures.count, 1);
});

test("EVL-01 malformed provider usage retains the entire reservation before retry", async () => {
  const run = await simulate({ config: { ...dry, limitUsd: 0.20 }, change() {
    return { status: 503, raw: '{"usage":{"input_tokens":null,"output_tokens":0}}' };
  } });
  assert.equal(run.stopped, "limit_reached");
  assert.equal(run.summary.usage.calls, 1);
  assert.equal(run.summary.heldUsd, run.attempts[0].reservedUsd);
  assert.deepEqual(run.summary.usage.missingUsageAttempts, [1]);
});
