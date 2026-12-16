// EVL-01: exercise the shipping optimizer in an isolated Node process.
// Every test uses the mock branch. No account or provider access.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import cases from "../evals/cases.json" with { type: "json" };
import { SYSTEM_PROMPT } from "../background/prompts/lyra.js";
import { archive, options } from "../tools/eval/run.mjs";
import { createClient } from "../tools/eval/client.mjs";
import { mockTransport } from "../tools/eval/mock.mjs";
import { evaluate } from "../tools/eval/pipeline.mjs";
import { summarize, wilson } from "../shared/eval/summary.js";
import { dimensions, validateVerdict } from "../shared/eval/protocol.js";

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
      const [first, second] = votes.map(({ request }) => {
        assert.ok(!request.fallbacks);
        const data = JSON.parse(request.messages[0].content);
        assert.deepEqual(Object.keys(data), ["task", "input", "facts", "criteria", "first", "second"]);
        assert.deepEqual(data.facts, c.facts);
        assert.deepEqual(data.criteria, c.criteria);
        assert.equal(data.task, task);
        for (const candidate of [data.first, data.second]) {
          assert.ok(!("variant" in candidate || "model" in candidate || "prompt" in candidate));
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
  const { providerFailures, productFailures, judgeFailures, comparisons } = summary.cohorts.all;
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
  assert.equal(summary.usage.retries, 5);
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
});

test("EVL-01 budget refuses even a retry before transport and lists every blocked case", async () => {
  let calls = 0;
  const run = await simulate({ config: { ...dry, limitUsd: 0.06 }, change() {
    calls++;
    return { status: 503, raw: "{}" };
  } });
  assert.equal(calls, 1);
  assert.equal(run.summary.stopped, "limit_reached");
  assert.equal(run.summary.usage.calls, 1);
  assert.ok(run.summary.heldUsd > 0 && run.summary.heldUsd <= 0.06);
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

test("EVL-01 strict verdict schema rejects unsupported scores, false unavailability and mechanical overrides", () => {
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
  assert.throws(() => validateVerdict(vote, data), /deterministic_conflict/);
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
