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
        case "maxWords": assert.ok(Number.isInteger(value) && value > 0, id); break;
        case "firstLine": assert.ok(value.trim(), id); break;
        default: assert.fail(`${id}: unknown check ${kind}`);
      }
    }
  }
});
