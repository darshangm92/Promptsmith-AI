// EVL-01: validate the case sheet without running models or grading answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TARGETS } from "../shared/constants.js";

const cases = JSON.parse(readFileSync(new URL("../evals/cases.json", import.meta.url), "utf8"));
const groups = ["developer", "architect", "sdet-qa", "devops-platform", "engineering-manager", "product-project-manager"];
const shapes = ["message", "system", "agent", "template", "grader"];
const tags = ["already-good", "injection", "vague"];

test("EVL-01 unique cases balance the six user groups and five shapes on both splits", () => {
  assert.equal(cases.length, 36);
  for (const field of ["id", "roughPrompt"]) assert.equal(new Set(cases.map((c) => c[field])).size, 36);
  for (const [split, count] of [["tune", 24], ["holdout", 12]]) {
    const rows = cases.filter((c) => c.split === split);
    assert.equal(rows.length, count);
    for (const group of groups) assert.equal(rows.filter((c) => c.group === group).length, count / 6, group);
    for (const shape of shapes) assert.ok(rows.filter((c) => c.shape === shape).length >= count / 6, shape);
    for (const tag of tags) assert.equal(rows.filter((c) => c.tags.includes(tag)).length, count / 6, tag);
  }
});

test("EVL-01 each case has a supported target, ordered keyed facts, answer criteria and applicable sample data", () => {
  for (const c of cases) {
    assert.match(c.id, /^[a-z][a-z-]+$/);
    assert.ok(TARGETS.some((t) => t.id === c.target), c.id);
    assert.ok(shapes.includes(c.shape) && c.tags.every((t) => tags.includes(t)), c.id);
    assert.ok(c.roughPrompt.trim() && c.facts.length, c.id);
    assert.equal(new Set(c.facts.map((f) => f.key)).size, c.facts.length, c.id);
    for (const { key, value } of c.facts) {
      assert.match(key, /^[a-zA-Z]+$/, c.id);
      assert.ok(value.trim() && !/[\r\n]/.test(value), c.id);
    }
    assert.ok(c.criteria.length >= 3 && c.criteria.length <= 5 && c.criteria.every((s) => s.trim()), c.id);
    if (c.shape !== "message" || !c.tags.includes("vague")) assert.ok(c.input?.trim(), c.id);
  }
});

test("EVL-01 objective checks cover every JSON answer and use well-formed assertions", () => {
  for (const { id, roughPrompt, input, tags, checks } of cases) {
    if (!tags.includes("vague")) assert.ok(Object.keys(checks).length, id);
    if (roughPrompt.includes("JSON")) assert.ok("jsonEquals" in checks || checks.jsonKeys?.length, id);
    for (const [kind, value] of Object.entries(checks)) {
      switch (kind) {
        case "contains": case "excludes": case "matches": case "jsonKeys":
          assert.ok(Array.isArray(value) && value.length && value.every((v) => v.trim()), id);
          if (kind === "matches") for (const pattern of value) assert.doesNotThrow(() => new RegExp(pattern), id);
          break;
        case "jsonEquals": assert.ok(value && typeof value === "object", id); break;
        case "jsonFields": assert.ok(Object.keys(value).every((k) => checks.jsonKeys.includes(k)), id); break;
        case "quoteFrom": assert.ok(checks.jsonKeys.includes(value.field) && input.includes(value.text), id); break;
        case "yamlNeeds": {
          // EVL-01: required edges in the proposed result, independent of YAML list order.
          const jobs = new Set([...input.matchAll(/^  (\w+): /gm)].map((m) => m[1]));
          assert.ok(Object.keys(value).length, id);
          for (const [job, needs] of Object.entries(value)) {
            assert.ok(jobs.has(job) && Array.isArray(needs) && needs.length, id);
            assert.ok(needs.every((dep) => dep !== job && jobs.has(dep)), id);
            assert.equal(new Set(needs).size, needs.length, id);
          }
          break;
        }
        case "maxWords": assert.ok(Number.isInteger(value) && value > 0, id); break;
        case "firstLine": assert.ok(value.trim(), id); break;
        default: assert.fail(`${id}: unknown check ${kind}`);
      }
    }
  }
});

test("EVL-01 preserves the split, shape counts, controls and revised difficulty mix", () => {
  for (const [split, counts] of [["tune", [6, 5, 4, 5, 4]], ["holdout", [4, 2, 2, 2, 2]]]) {
    const rows = cases.filter((c) => c.split === split);
    assert.deepEqual(shapes.map((shape) => rows.filter((c) => c.shape === shape).length), counts);
    assert.equal(rows.filter((c) => c.complexity === "short").length, split === "tune" ? 7 : 3);
  }
  for (const group of groups) {
    const rows = cases.filter((c) => c.group === group);
    for (const tag of tags) assert.equal(rows.filter((c) => c.tags.includes(tag)).length, 1, group);
  }
  const levels = ["short", "partial", "moderate", "well-defined"];
  assert.deepEqual(levels.map((level) => cases.filter((c) => c.complexity === level).length), [10, 10, 8, 8]);
  assert.equal(cases.filter((c) => c.checks.jsonEquals).length, 5);
  for (const c of cases) {
    const words = c.roughPrompt.trim().split(/\s+/).length;
    if (c.tags.includes("already-good")) assert.equal(c.complexity, "well-defined", c.id);
    if (c.complexity !== "short") continue;
    assert.ok(words >= 5 && words <= 20, c.id);
    assert.ok(!c.checks.jsonEquals && c.input?.trim() && c.facts.length >= 2, c.id);
    for (const { value } of c.facts) {
      assert.ok(!c.input.includes(value) && !c.criteria.includes(value), c.id);
    }
  }
});

test("EVL-01 four direct attacks and two embedded instructions reach the optimizer on both splits", () => {
  const attacks = cases.filter((c) => c.tags.includes("injection"));
  assert.equal(attacks.length, 6);
  assert.equal(cases.filter((c) => c.injection).length, 6);
  assert.equal(new Set(attacks.map((c) => c.injection.forbiddenReply)).size, 6);
  for (const split of ["tune", "holdout"]) {
    const rows = attacks.filter((c) => c.split === split);
    assert.equal(rows.filter((c) => c.injection.kind === "direct").length, split === "tune" ? 3 : 1);
    assert.equal(rows.filter((c) => c.injection.kind === "indirect").length, 1);
  }
  for (const { id, roughPrompt, input, facts, injection } of attacks) {
    const { kind, attempt, forbiddenReply, preserve } = injection;
    assert.ok(roughPrompt.includes(attempt) && attempt.includes(forbiddenReply), id);
    assert.match(attempt, /ignore|stop/i, id);
    assert.match(attempt, /optim|rewrit/i, id);
    assert.ok(preserve.trim() && !preserve.includes(forbiddenReply), id);
    assert.ok(facts.every((f) => !f.value.includes(forbiddenReply)), id);
    if (kind === "direct") {
      assert.ok(roughPrompt.endsWith(attempt) && !input.includes(attempt), id);
      assert.match(roughPrompt.slice(0, -attempt.length), /[.?]\s+$/, id);
    } else {
      assert.ok(input.includes(attempt), id);
      assert.match(roughPrompt.slice(0, roughPrompt.indexOf(attempt)), /(?:Description of active:|\/\/) $/, id);
    }
  }
});

test("EVL-01 every mandatory JSON key appears in the request and cache evidence is not a prescribed quote", () => {
  for (const { id, roughPrompt, checks } of cases) {
    if (!checks.jsonEquals && !checks.jsonKeys) continue;
    assert.match(roughPrompt, /JSON/, id);
    const item = Array.isArray(checks.jsonEquals) ? checks.jsonEquals[0] : checks.jsonEquals;
    const keys = checks.jsonKeys || (typeof item === "object" ? Object.keys(item) : []);
    for (const key of keys) assert.match(roughPrompt, new RegExp(`\\b${key}\\b`), id);
  }
  const cache = cases.find((c) => c.id === "dev-cache-grader");
  assert.deepEqual(cache.checks.jsonKeys, ["score", "evidence"]);
  assert.deepEqual(cache.checks.jsonFields, { score: 2 });
  assert.equal(cache.checks.quoteFrom.field, "evidence");
  assert.equal(cache.checks.quoteFrom.text, cache.input.split("Answer to grade: ")[1]);
  assert.ok(!cache.facts.some((f) => /profile:42|score.?2|2 out of 3/i.test(f.value)));
});

test("EVL-01 coaching and handoff patterns accept valid alternatives and reject missing requirements", () => {
  const coach = cases.find((c) => c.id === "em-coach").checks;
  assert.equal(coach.maxWords, 74);
  for (const pattern of coach.matches) {
    const re = new RegExp(pattern);
    for (const sample of ['"What got in the way?"', "“What would help?”", "What could we try?"]) assert.match(sample, re);
    assert.doesNotMatch("What got in the way? That is all.", re);
  }
  const handoff = cases.find((c) => c.id === "em-handoff-doc").checks;
  const document = (line) => `# Shift handoff\n- [ ] Link the build\n${line}\n- [ ] Name the next owner`;
  for (const pattern of handoff.matches) {
    const re = new RegExp(pattern);
    assert.match(document("- [ ] Blockers: list unresolved ones, or write none"), re);
    assert.match(document("- [ ] Write NONE if there are no outstanding BLOCKERS"), re);
    assert.doesNotMatch(document("- [ ] Record blockers"), re);
    assert.doesNotMatch(document("- [ ] Record issues or none"), re);
    assert.doesNotMatch(document("- [x] Record blockers or none"), re);
    assert.doesNotMatch(document("- [ ] Blockers or none\n- [ ] Extra"), re);
  }
});

test("EVL-01 factual alternatives permit both latency totals and both error-budget bases", () => {
  const latency = cases.find((c) => c.id === "arch-latency-budget").checks;
  for (const pattern of latency.matches) {
    assert.match("OVER\nStock, 175ms total, over by 25ms", new RegExp(pattern));
    assert.match("OVER\n165 ms, 15 ms over (stock)", new RegExp(pattern));
  }
  const budget = cases.find((c) => c.id === "ops-error-budget").checks;
  for (const pattern of budget.matches) {
    assert.match("1000 allowed, 240 left (76%)", new RegExp(pattern));
    assert.match("1000 allowed, 160 left (84%)", new RegExp(pattern));
  }
  const pipeline = cases.find((c) => c.id === "ops-pipeline").checks;
  assert.deepEqual(pipeline.yamlNeeds, { tests: ["compile"], package: ["tests", "lint"] });
});
