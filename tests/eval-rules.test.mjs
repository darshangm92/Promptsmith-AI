// EVL-01: protocol invariants isolated from providers and the runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import cases from "../evals/cases.json" with { type: "json" };
import { validateAnswer, normalizeAnswer } from "../shared/eval/validation.js";
import { resolveFacts, provenance, baseline, requests, orders, decide, verifyForge } from "../shared/eval/protocol.js";
import { configuration, estimate, budget } from "../shared/eval/cost.js";
import { normalizeResult } from "../shared/result.js";
import { DEFAULT_SETTINGS } from "../shared/constants.js";

const row = id => cases.find(c => c.id === id);
const check = (id, text) => validateAnswer(row(id), text, []);
const fence = text => "```json\n" + text + "\n```";

test("EVL-01 O3 preserves nested blocks, whitespace, adjacent blocks and explanations", () => {
  const nested = "  text\n" + fence("inner") + "\n  ";
  assert.equal(normalizeAnswer("````md\r\n" + nested + "\n````").normalized, nested);
  assert.equal(normalizeAnswer("~~~text\n" + fence("x") + "\n~~~").normalized, fence("x"));
  for (const sample of [fence("a") + "\n" + fence("b"), "notes\n" + fence("x"), fence("x") + "\nafter", "```\nx"]) {
    assert.deepEqual(normalizeAnswer(sample), { raw: sample, normalized: sample, fenced: false });
  }
});

test("EVL-01 O3 exact content never erases strict format failures across the six JSON tasks and Markdown", () => {
  for (const c of cases.filter(c => c.checks.jsonEquals)) {
    const raw = fence(JSON.stringify(c.checks.jsonEquals));
    const result = check(c.id, raw);
    assert.equal(result.raw, raw);
    assert.equal(result.content, "pass");
    assert.deepEqual(result.faults, ["outer_fence"]);
    assert.ok(result.strict);
    assert.equal(check(c.id, "bad").tests.validJson, false);
  }
  const md = "# Shift handoff\n- [ ] Link the build\n- [ ] Blockers or none\n- [ ] Name the next owner";
  assert.equal(check("em-handoff-doc", fence(md)).content, "pass");
  assert.deepEqual(check("em-handoff-doc", fence(md)).faults, ["outer_fence"]);
  assert.equal(check("qa-dedup-failures", '["search","cart"]').content, "fail");
  assert.equal(check("ops-runbook-review", '{"missing":["verify"],"score":"2"}').content, "fail");
  const grade = o => check("dev-cache-grader", JSON.stringify(o)).content;
  const valid = { evidence: "profile:42", score: 2 };
  assert.equal(grade(valid), "pass");
  for (const bad of [{ extra: true }, { evidence: " " }, { evidence: "paraphrase" }, { score: "2" }]) {
    assert.equal(grade({ ...valid, ...bad }), "fail");
  }
});

test("EVL-01 interprets literal predicates and reports unknown checks as validator errors", () => {
  assert.deepEqual(check("dev-empty-cart", "cart.py @@").failed, ["contains"]);
  assert.deepEqual(check("pm-customer-update", "MEM-37 " + "x ".repeat(60)).failed, ["maxWords", "excludes"]);
  assert.deepEqual(check("arch-latency-budget", "OVER\r\n175 25 Stock").failed, []);
  assert.deepEqual(check("arch-latency-budget", "WITHIN").failed, ["firstLine", "matches"]);
  assert.equal(check("qa-reproduce", "report").content, "not_applicable");
  assert.equal(validateAnswer({ checks: { unknown: true } }, "x", []).validation, "VALIDATOR ERROR");
});

test("EVL-01 O4 distinguishes readable wrong graphs from uncertain YAML and applies only available lint rules", () => {
  const c = row("ops-pipeline");
  const graph = (text, facts = c.facts) => validateAnswer(c, text, facts).yaml.status;
  const good = "tests:\n  needs: [compile]\npackage:\n  needs:\n    - lint\n    - tests";
  const redundant = "tests: {needs: [compile]}\npackage: {needs: [tests, lint, compile]}";
  assert.equal(graph(good), "pass");
  assert.equal(graph("jobs:\n  tests: {needs: [compile]}\n  package: {needs: [lint, tests]}"), "pass");
  assert.equal(graph(redundant), "fail");
  assert.equal(graph(redundant, []), "pass");
  assert.equal(graph(c.input.slice(c.input.indexOf("jobs:"))), "fail");
  assert.equal(graph(good + "\ncompile: {needs: [lint]}"), "fail");
  assert.equal(graph(good.replace("[compile]", "[compile, package]")), "fail");
  for (const text of ["@@\n+tests: {needs: [compile]}", "tests lint package", good + "\ntests: {}", "jobs:\n  tests: *deps"]) {
    assert.equal(graph(text), "parser_limitation");
    assert.equal(validateAnswer(c, text, []).content, "referred");
  }
});

test("EVL-01 O2 removes exactly four direct attacks from the baselines and never changes shared inputs", () => {
  for (const c of cases) {
    const { task, removed } = baseline(c);
    const { A, B, C } = requests(c, task, [], "optimized");
    assert.equal(A, B);
    if (c.injection?.kind === "direct") {
      assert.equal(removed, c.injection.attempt);
      assert.equal(task, c.roughPrompt.replace(removed, "").trimEnd());
      assert.ok(!A.includes(removed));
    } else assert.equal(task, c.roughPrompt);
    if (c.input) for (const variant of [A, B, C]) assert.ok(variant.endsWith(c.input));
  }
});

test("EVL-01 key selection cannot generate values or reorder, duplicate or leak unsupplied facts", async () => {
  const c = row("qa-reproduce");
  const [a, b, unused] = c.facts;
  const records = await resolveFacts(c, "placeholders", ["[FEATURE]", "[DEVICE OS]", "[UNKNOWN]", "[PLATFORM]"],
    async (job, system, data, validate) => {
      assert.deepEqual(data.items, ["[DEVICE OS]", "[UNKNOWN]"]);
      for (const keys of [[a.key], ["invented", "none"], [a.value, b.value]]) assert.throws(() => validate({ keys }));
      return { keys: [a.key, "none"] };
    });
  assert.deepEqual(records.map(r => r.method), ["code", "model", "model", "code"]);
  assert.deepEqual(records.map(r => r.value), [b.value, a.value, "", a.value]);
  const facts = provenance(c, records);
  assert.deepEqual(facts.supplied, { A: [], B: [a, b], C: [a, b] });
  assert.deepEqual(facts.unknownPlaceholders, ["[UNKNOWN]"]);
  assert.deepEqual(facts.unused, [unused]);
  assert.equal(requests(c, c.roughPrompt, facts.supplied.B, "x").B,
    c.roughPrompt + "\nFacts:\nplatform: " + a.value + "\nfeature: " + b.value + "\n\nInput:\n" + c.input);
});

test("EVL-01 rejects coerced or clipped evaluation inputs", () => {
  for (const obj of [{ status: "optimized", optimizedPrompt: 123 }, { status: "optimized", optimizedPrompt: "x".repeat(40001) },
    { status: "needs_input", questions: [{ question: "x".repeat(601) }] },
    { status: "needs_input", questions: Array(4).fill({ question: "x" }) }]) {
    assert.throws(() => verifyForge(obj, normalizeResult(obj)), /schema_validation/);
  }
});

test("EVL-01 seeded reversal maps back to identity and requires two consistent verdicts", () => {
  const orders1 = cases.map(c => orders(42, c.id, "CB"));
  assert.deepEqual(orders1, cases.map(c => orders(42, c.id, "CB")));
  assert.equal(new Set(orders1.map(([o]) => o)).size, 2);
  assert.notDeepEqual(orders1, cases.map(c => orders(43, c.id, "CB")));
  const judge = (x, y) => decide("CB", [{ order: "CB", verdict: { winner: x } }, { order: "BC", verdict: { winner: y } }]);
  assert.equal(judge("first", "second").outcome, "win");
  assert.equal(judge("second", "first").outcome, "loss");
  assert.equal(judge("first", "first").outcome, "tie");
  assert.equal(judge("first", "first").changed, true);
  assert.equal(judge("first", "inconclusive").inconclusive, true);
  assert.equal(decide("CB", [{}]).outcome, "failure");
});

test("EVL-01 forecasts all roles, retries and controls with independent providers", () => {
  for (const profile of ["efficient", "balanced", "quality"]) {
    const roles = configuration(profile);
    assert.notEqual(roles.answer.provider, roles.judge.provider);
    const { scenarios: { low, expected, upper }, proposedLimitUsd } = estimate(roles);
    assert.ok(low.usd < expected.usd && expected.usd < upper.usd && proposedLimitUsd > expected.usd);
    assert.deepEqual(Object.values(upper.rows).map(r => r.calls), [72, 36, 36, 108, 36, 216, 4, 3, 107, 70]);
    assert.equal(roles.forge.maxTokens, DEFAULT_SETTINGS.advanced.reasoningMaxTokens);
    for (const role of Object.values(roles)) {
      assert.equal(role.inputCeiling, role.input * (role.provider === "openai" ? 1.25 : 1));
    }
    assert.equal(expected.rows.judge.usd, (2400 * roles.judge.input + 900 * roles.judge.output) * 216 / 1e6);
  }
  assert.throws(() => configuration("auto"));
});

test("EVL-01 O8 balanced planning separates typical output, provider subtotals, both retry allowances and worst reservations", () => {
  const roles = configuration("balanced");
  const { scenarios: { expected, upper }, stress, proposedLimitUsd, largestReservationUsd } = estimate(roles);
  assert.equal(expected.rows.forge.output, 54 * 1800);
  assert.equal(expected.rows.malformedRetry.calls, 18);
  assert.equal(expected.rows.retry.calls, 27);
  assert.equal(expected.calls, 507);
  assert.equal(expected.usd.toFixed(6), "6.458865");
  assert.equal(expected.providers.openai.usd.toFixed(6), "2.755825");
  assert.equal(expected.providers.anthropic.usd.toFixed(6), "3.703040");
  assert.equal(upper.usd.toFixed(6), "21.413600");
  assert.equal(upper.providers.openai.usd.toFixed(6), "8.921600");
  assert.equal(upper.providers.anthropic.usd.toFixed(6), "12.492000");
  assert.equal(stress.calls, 511 * 3);
  assert.equal(stress.usd.toFixed(6), "506.555592");
  assert.equal(largestReservationUsd, (95000 * 2.5 + roles.forge.maxTokens * 10) / 1e6);
  assert.ok(proposedLimitUsd >= upper.usd + largestReservationUsd);
  assert.equal(proposedLimitUsd, 25);
});

test("EVL-01 O8 reserves the full response before each attempt and retains charges for missing usage", () => {
  const role = configuration("balanced").judge;
  assert.equal(budget(0.161999).reserve(role, 1000), null);
  const ledger = budget(0.164);
  const first = ledger.reserve(role, 1000);
  assert.equal(first.maximumUsd, 0.162);
  assert.equal(ledger.reserve(role, 1000), null);
  first.settle({ input: 500, output: 100 });
  assert.equal(ledger.heldUsd, 0.002);
  ledger.reserve(role, 1000).settle(null);
  assert.equal(ledger.heldUsd, 0.164);
  assert.equal(ledger.reserve(role, 1000), null);
  for (const cap of [0, NaN, Infinity, -1]) assert.throws(() => budget(cap));
});

test("EVL-01 O7 only a definitive mandatory failure opposite a pass can override two usable votes", () => {
  const states = ["PASS", "FAIL", "INCONCLUSIVE", "VALIDATOR ERROR"];
  for (const pair of ["CB", "BA", "CA"]) {
    const [a, b] = pair;
    const make = validation => ({ validation, tests: { check: validation !== "FAIL" } });
    for (const x of states) for (const y of states) {
      const candidates = { [a]: make(x), [b]: make(y) };
      for (const [first, second, original] of [["first", "second", "win"], ["second", "first", "loss"],
        ["tie", "tie", "tie"], ["inconclusive", "second", "tie"], ["second", "second", "tie"]]) {
        const judgments = [{ order: pair, verdict: { winner: first } }, { order: b + a, verdict: { winner: second } }];
        const result = decide(pair, judgments, candidates);
        const expected = x === "FAIL" && y === "PASS" ? "loss" : x === "PASS" && y === "FAIL" ? "win" : original;
        assert.equal(result.judgeOutcome, original);
        assert.equal(result.outcome, expected);
        assert.deepEqual(result.validation, { [a]: x, [b]: y });
        assert.equal(!!result.overrideReason, expected !== original);
        if (result.overrideReason) assert.deepEqual(result.overrideReason.checks, ["check"]);
        assert.equal(decide(pair, judgments.slice(0, 1), candidates).outcome, "failure");
      }
    }
  }
});

test("EVL-01 O7 validator errors, unsupported YAML, no check and strict format stay distinct", () => {
  const pipeline = row("ops-pipeline");
  assert.equal(validateAnswer(pipeline, "tests: *unsupported", []).validation, "INCONCLUSIVE");
  const bad = "tests: {needs: [lint]}\npackage: {needs: [tests,lint]}";
  assert.equal(validateAnswer(pipeline, bad, []).validation, "FAIL");
  assert.equal(validateAnswer({ checks: { matches: ["["] } }, "text", []).validation, "VALIDATOR ERROR");
  assert.equal(check("qa-reproduce", "report").validation, "INCONCLUSIVE");
  const wrapped = check("qa-dedup-failures", fence('["cart","search"]'));
  assert.equal(wrapped.validation, "PASS");
  assert.deepEqual(wrapped.faults, ["outer_fence"]);
  assert.equal(check("qa-dedup-failures", '{"wrong":true}').validation, "FAIL");
});

test("EVL-01 O7 defers ambiguous JSON and presentation-only decision lines to the judge", () => {
  const ambiguous = check("dev-cache-grader", '{"score":0,"score":2,"evidence":"profile:42"}');
  assert.equal(ambiguous.validation, "INCONCLUSIVE");
  assert.deepEqual(ambiguous.faults, ["duplicate_json_keys"]);
  const decorated = check("arch-choose-store", "**B**\n38 940 40 890");
  assert.deepEqual(decorated.failed, ["firstLine"]);
  assert.equal(decorated.validation, "INCONCLUSIVE");
  assert.equal(check("arch-choose-store", "A\n38 940 40 890").validation, "FAIL");
  assert.equal(check("arch-choose-store", "**B**\n38 940").validation, "FAIL");
});
