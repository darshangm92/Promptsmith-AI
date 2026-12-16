import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPrompt, refinementContext } from "../shared/checks.js";
import { filledPrompt, normalizeResult } from "../shared/result.js";
import { runOptimize } from "../background/optimize.js";

function entry(roughPrompt, optimizedPrompt, input = {}, result = {}) {
  return {
    id: "root", pass: "optimize", input: { roughPrompt, ...input },
    result: normalizeResult({ optimizedPrompt, ...result }), filled: {},
  };
}

test("CHK-01 added and dropped facts retain exact text and offsets, including compound facts", () => {
  const before = ["Node 18", "2.0.3", "17", "https://old.test/v1", "src/pay.ts", "pay.test.ts", "Red Oak", "saveDraft", "order_id"];
  const after = ["Node 22", "2.0.4", "20", "https://new.test/v2", "/var/pay.ts", "pay.spec.ts", "Blue Oak", "sendDraft", "plan_id"];
  const format = (values) => values.map((v, i) => i === 6 ? `"${v}"` : v).join(", ") + ".";
  const e = entry(format(before), "🔎 " + format(after));
  const { findings } = checkPrompt(e);
  for (const [kind, expected] of [["added", after], ["dropped", before]]) {
    assert.deepEqual(findings.filter((f) => f.kind === kind).map((f) => f.text).sort(), expected.sort());
  }
  for (const f of findings) {
    const text = f.kind === "added" ? filledPrompt(e) : e.input.roughPrompt;
    assert.equal(text.slice(f.start, f.start + f.text.length), f.text);
  }
});

test("CHK-01 defaults are distinguished from warnings and list numbering is ignored", () => {
  const e = entry("Plan the upgrade.", "1. Use Node 18.\n  2) Allow 5 retries.\n(3) Wait 1.5 seconds.", {},
    { assumptions: ["Assume Node 18."] });
  assert.deepEqual(checkPrompt(e).findings.map((f) => [f.text, f.declared]),
    [["Node 18", true], ["5", false], ["1.5", false]]);
});

test("CHK-01 distinguish quoted project numbers and timing, ignoring XML closing tags", () => {
  const e = entry('Describe "Phase 2" in 50ms.', '<task>Describe "Phase 3" in 60ms.</task>');
  assert.deepEqual(checkPrompt(e).findings.map((f) => f.text), ["Phase 3", "60ms", "Phase 2", "50ms"]);
});

test("CHK-01 mixed-case placeholders, repeated blanks, filled values and style", () => {
  const e = entry("Use [project v2.0].",
    "For [Your team], think step-by-step. MUST check [BUILD 123]. CRITICAL for [BUILD 123].",
    {}, { placeholders: ["[Your team]"] });
  assert.deepEqual(checkPrompt(e).findings.map((f) => [f.kind, f.text]), [
    ["unfilled", "[Your team]"], ["unfilled", "[BUILD 123]"],
    ["style", "think step-by-step"], ["style", "MUST"], ["style", "CRITICAL"],
  ]);
  e.filled = { "[Your team]": "Team 42", "[BUILD 123]": "7" };
  const { findings } = checkPrompt(e);
  assert.equal(findings.length, 3);
  for (const f of findings) assert.equal(filledPrompt(e).slice(f.start, f.start + f.text.length), f.text);
  assert.equal(checkPrompt(entry("", "Think step by step.")).findings[0].kind, "style");
});

test("CHK-01 a version filled separately survives the next refinement without false warnings", () => {
  const parent = entry("Use Node [VERSION].", "Use Node [VERSION].");
  parent.filled = { "[VERSION]": "18" };
  assert.deepEqual(checkPrompt(parent).findings, []);
  const child = entry(parent.input.roughPrompt, "Use Node.js version 18.");
  child.pass = "refine";
  child.checkContext = refinementContext(parent);
  assert.deepEqual(checkPrompt(child).findings, []);
  assert.deepEqual(checkPrompt(entry("18 retries", "Use Node 18")).findings.map((f) => f.text), ["Node 18", "18"]);
  assert.deepEqual(checkPrompt(entry("Use Node 18", "Use Java 18")).findings.map((f) => f.text), ["Java 18", "Node 18"]);
});

test("CHK-01 local paths and compact units can be reformatted without changing the facts", () => {
  const e = entry("Check ./src/pay.ts in 500ms.", "In 500 ms, check src/pay.ts.");
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt = "In 550 ms, check src/pay.ts.";
  assert.deepEqual(checkPrompt(e).findings.map((f) => f.text), ["550 ms", "500ms"]);
});

test("CHK-01 dropped facts retain their source, excluding the model's question", () => {
  const e = entry("Fix pay.ts", "Fix the flow.", {
    extra: "Check /charges", answers: [{ question: "Why 27?", answer: "Use 30" }], refinement: "Also see getPlan()",
  });
  assert.deepEqual(checkPrompt(e).findings.map((f) => [f.source, f.text]), [
    ["original", "pay.ts"], ["notes", "/charges"], ["answer 1", "30"], ["refinement", "getPlan"],
  ]);
});

const faithful = [
  ["Fix src/checkout/pay.ts with tests in pay.test.ts.", "Update `src/checkout/pay.ts` and cover the fix in `pay.test.ts`."],
  ["Use Node.js v20 and Python 3.12.", "Use Python 3.12 with Node 20."],
  ["Visit https://demo.test/api/v1?a=9&b=7.", "Open [demo](https://demo.test/api/v1?a=9&b=7)."],
  ["Write 3 scenarios under 200 words.", "1. Give 3 scenarios.\n2. Stay below 200 words."],
  ["Set retry_count to 4 in fetchData().", "For `fetchData` set `retry_count` to 4."],
  ['Email "South Ridge" about the cutover.', "Write a cutover email for South Ridge."],
  ["Audit Cedar Grove.", "Audit the project ‘Cedar Grove’."],
  ["Compare v1.4.6 with 1.4.5.", "Compare releases 1.4.5 and 1.4.6."],
  ["Keep 99.9% uptime for 1,000 users.", "Support 1000 users with 99.9% uptime."],
  ["POST /charges, then call Orders.save().", "1) POST `/charges`.\n2) Call `Orders.save()`."],
];
for (const [i, [rough, result]] of faithful.entries()) {
  test(`CHK-01 faithful rewrite ${i + 1} has no added or dropped facts`, () => {
    assert.deepEqual(checkPrompt(entry(rough, result)).findings, []);
  });
}

test("CHK-01 a 1.1 refinement follows parentId, including through another refinement and a missing ancestor", () => {
  const root = entry("Write tests.", "Use [PORT]", { extra: "Node 18" });
  root.filled = { "[PORT]": "8080" };
  const child = { ...entry("Write tests.", "Use Node 18 on 8080."), pass: "refine", id: "c", parentId: "root" };
  const next = { ...child, id: "n", parentId: "c" };
  const history = [root, child];
  assert.deepEqual(checkPrompt(next, history), { complete: true, findings: [] });
  next.result.optimizedPrompt = "Use Node 18 on 9090. MUST set [NAME].";
  assert.deepEqual(checkPrompt(next, history).findings.map((f) => f.kind), ["unfilled", "added", "dropped", "style"]);
  const missing = checkPrompt(next, [child]);
  assert.equal(missing.complete, false);
  assert.deepEqual(missing.findings.map((f) => f.kind), ["unfilled", "style"]);
  assert.equal(refinementContext(next, [{ ...child, parentId: "n" }]).complete, false);
  assert.equal(checkPrompt({ ...next, checkContext: refinementContext(child) }, history).complete, false);
});

test("CHK-01 runOptimize keeps notes, answers, fills and refinements through two generations without changing the wire message", async (t) => {
  const parent = entry("Fix the bug", "Check [PORT]", {
    targetAI: "Claude", extra: "Use Node 18", answers: [{ question: "Which file?", answer: "src/pay.ts" }],
  }, { mode: "DETAIL", requestType: "Technical", slots: [{ slot: "Tone", value: "Direct" }], scorecard: ["Zero invented facts"] });
  parent.filled = { "[PORT]": "8080" };
  const data = { psCurrent: parent, psSettings: { provider: "ollama" } };
  const area = { get: async () => data };
  globalThis.chrome = { storage: { local: area, session: area } };
  t.after(() => { delete globalThis.chrome; });
  const messages = [];
  const replies = ["Use Node 18 on 8080 in src/pay.ts. Set 5 retries for [PATH].",
    "Use Node 18 on 8080 in src/pay.ts. Set 5 retries for /orders. Limit to 30 seconds."];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    messages.push(JSON.parse(options.body).messages.at(-1).content);
    const content = JSON.stringify({ optimizedPrompt: replies.shift() });
    return Response.json({ choices: [{ message: { content } }] });
  });
  const refine = (refinement) => runOptimize({ pass: "refine", parentId: data.psCurrent.id, roughPrompt: "Fix the bug", refinement });
  const child = await refine("Set 5 retries");
  assert.equal(messages[0], `ITERATION REQUEST (follow the Iteration Protocol; do not restart Diagnose).
Refinement requested: Set 5 retries
Target AI: Claude
Mode: DETAIL
Request type: Technical

Previous slot decisions (keep unless the refinement changes them):
[
  {
    "slot": "Tone",
    "status": "filled",
    "value": "Direct"
  }
]

Previous acceptance criteria (re-verify against these):
[
  "Zero invented facts"
]

Previous optimized prompt:
<<<
Check 8080
>>>

Original rough prompt, for context only:
<<<
Fix the bug
>>>

Return the full JSON object.`);
  child.filled = { "[PATH]": "/orders" };
  data.psCurrent = child;
  const grandchild = await refine("Limit to 30 seconds");
  assert.equal(messages.length, 2);
  assert.deepEqual(checkPrompt(grandchild), { complete: true, findings: [] });
  assert.equal("scores" in grandchild, false);
  grandchild.result.optimizedPrompt = "Do the work.";
  assert.deepEqual(checkPrompt(grandchild).findings.map((f) => f.text).sort(),
    ["/orders", "src/pay.ts", "8080", "Node 18", "30", "5"].sort());
});
