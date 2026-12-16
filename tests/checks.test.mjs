import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPrompt, refinementContext } from "../shared/checks.js";
import { filledPrompt, normalizeResult } from "../shared/result.js";
import { runOptimize } from "../background/optimize.js";
import { LYRA_V3 } from "../background/prompts/lyra.js";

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
  assert.deepEqual(checkPrompt(entry("Fix the tests", "Use Node 18", {
    answers: [{ question: "How many retries?", answer: "18" }],
  })).findings.filter((f) => f.kind === "added").map((f) => f.text), ["Node 18"]);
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

test("CHK-01 the production LYRA voice block and adapted style examples are instructions", () => {
  const voice = LYRA_V3.match(/Voice and authenticity rules:[\s\S]*?(?=Scale this block:)/)[0];
  assert.match(voice, /"As an AI\.\.\."/);
  assert.match(voice, /"unlock"/);
  const e = entry("Write an email to my client saying the report is late",
    `Tell my client the report is late.\n${voice}Avoid filler phrases like “As a reminder” and “To sum up”.`);
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt += '\nAddress it to "Blue Oak" by Friday. Avoid contacting "Red Pine".';
  assert.deepEqual(checkPrompt(e).findings.map((f) => f.text).sort(), ["Blue Oak", "Friday", "Red Pine"]);
});

const paraphrasedVoice = [
  '- Never write "As an AI" or "I hope this helps".',
  '- Do not use "Moreover", "Furthermore" or "In conclusion".',
  '- Avoid "delve", "leverage", "robust" and "seamless".',
].join("\n");

test("CHK-01 paraphrased LYRA voice instructions work as a block or as abbreviated rules", () => {
  const rough = "Write an email to my client saying the report is late";
  for (const rule of [paraphrasedVoice, ...paraphrasedVoice.split("\n"),
    'Do not begin with "I hope this email finds you well".', 'Avoid words like "unlock".']) {
    assert.deepEqual(checkPrompt(entry(rough, `Tell my client the report is late.\n${rule}`)).findings, [], rule);
  }
});

test("CHK-01 ordinary rewordings of voice instructions recognize new wording and list punctuation", () => {
  for (const rule of [
    "Don't open the email with ‘I trust you are well’ or close with ‘Hope that helps’.",
    "Never say “As a language model” or “Happy to help”.",
    "Avoid using ‘delve’, ‘amplify’, or ‘elevate’.",
    "Avoid opening with ‘Good morning’ or ending with ‘Happy to help’.",
    'Avoid "amplify" and "elevate" in your reply.',
    'Do not use "Moreover" or "Furthermore" in the email.',
    'Skip stock phrases such as "At the end of the day" and "To sum up".',
    'Leave out buzzwords like "synergy" and "streamline".',
    'Do not start with "As an AI..." or finish with "I hope this helps".',
  ]) assert.deepEqual(checkPrompt(entry("Write the update.", rule)).findings, [], rule);
});

test("CHK-01 the production voice block leaves nearby technical constraints and unsupported facts selectable", () => {
  const voice = LYRA_V3.match(/Voice and authenticity rules:[\s\S]*?(?=Scale this block:)/)[0];
  const rough = 'Only change code under src/billing. Use Node 18 and pay.spec.ts. Address it to "Blue Oak".';
  const e = entry(rough, `${voice}\n${rough}`);
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt = voice + 'Avoid filler phrases like "delve" and address it to "Red Pine" by Friday. ' +
    'Do not use "Redis" or "trace.log". Use Node 20 and set a 2-second limit.';
  const { findings } = checkPrompt(e);
  assert.deepEqual(findings.filter((f) => f.kind === "added").map((f) => f.text).sort(),
    ["2", "Friday", "Node 20", "Red Pine", "Redis", "trace.log"]);
  assert.deepEqual(findings.filter((f) => f.kind === "dropped").map((f) => f.text).sort(),
    ["Blue Oak", "Node 18", "pay.spec.ts", "src/billing"]);
  for (const f of findings) {
    const text = f.kind === "added" ? filledPrompt(e) : rough;
    assert.equal(text.slice(f.start, f.start + f.text.length), f.text);
    assert.ok(!f.declared);
  }
});

test("CHK-01 a voice instruction stops at a new action and does not exempt names, facts or code", () => {
  const e = entry("Write a report.", [
    paraphrasedVoice,
    'Avoid contacting "Red Pine". Address it to "Blue Oak".',
    'Avoid words like "unlock" and confirm "The contract was signed".',
    'Never use "Acme Corp" or "Phase 2". Do not use "private" as the bucket name.',
    'Avoid `unsafe`. Never use "saveDraft" or "order_id".',
    'Set the command to "delve". Require manager approval. Use Redis.',
  ].join("\n"));
  const { findings } = checkPrompt(e);
  assert.deepEqual(findings.map((f) => f.text).sort(), [
    "Red Pine", "Blue Oak", "The contract was signed", "Acme Corp", "Phase 2", "private", "unsafe",
    "saveDraft", "order_id", "delve", "manager approval", "Redis",
  ].sort());
  assert.ok(findings.every((f) => f.kind === "added" && !f.declared));
  assert.equal(findings.find((f) => f.text === "delve").start, filledPrompt(e).lastIndexOf("delve"));
});

test("CHK-01 user-supplied wording requirements and technical exclusions still warn when lost", () => {
  const rough = 'Never write "pending". Avoid "production" as the namespace. Do not use "Node 18".';
  assert.deepEqual(checkPrompt(entry(rough, rough)).findings, []);
  const { findings } = checkPrompt(entry(rough, paraphrasedVoice));
  assert.deepEqual(findings.map((f) => f.text).sort(), ["Node 18", "pending", "production"]);
  assert.ok(findings.every((f) => f.kind === "dropped" && f.source === "original"));
});

test("CHK-01 quoted configuration values, dates and time limits survive negative instructions", () => {
  const e = entry("Draft instructions.", [
    'Avoid "unsafe" mode. Do not use "root" for the account.',
    'Never write "deployment succeeded" to trace.log.',
    'Avoid "tomorrow" or "two days". Avoid "Red Pine".',
    'Avoid words like "unlock" and use "Acme" as the vendor.',
  ].join("\n"));
  assert.deepEqual(checkPrompt(e).findings.map((f) => f.text).sort(),
    ["unsafe", "root", "deployment succeeded", "trace.log", "tomorrow", "two days", "Red Pine", "Acme"].sort());
});

test("CHK-01 a voice example cannot supply a command, but a user's ban supplies the literal", () => {
  const task = 'Set the command to "unlock".';
  const voice = 'Avoid words like "unlock".';
  assert.deepEqual(checkPrompt(entry(task, voice)).findings.map((f) => [f.kind, f.text]), [["dropped", "unlock"]]);
  // CHK-01 compares literal evidence. It cannot judge whether the rewrite obeyed the ban.
  assert.deepEqual(checkPrompt(entry(voice, task)).findings, []);
  assert.deepEqual(checkPrompt(entry(task, voice + " " + task)).findings, []);
  const contact = 'Avoid contacting "unlock".';
  for (const [original, start] of [
    [voice + " " + task, voice.length + 1 + task.indexOf("unlock")],
    [task + " " + voice, task.indexOf("unlock")],
    [contact, contact.indexOf("unlock")],
  ]) {
    assert.deepEqual(checkPrompt(entry(original, voice)).findings,
      [{ kind: "dropped", source: "original", text: "unlock", start }]);
  }
});

for (const cue of ["Do not mention", "Must not contain", "Exclude", "Without",
  "Stop using", "Steer clear of", "Banned words:", "Forbidden terms:"]) {
  test(`CHK-01 user prohibition immediately after ${cue} survives a rewrite`, () => {
    const original = `${cue} "salary" and "home address".`;
    assert.deepEqual(checkPrompt(entry(original, 'Do not include "salary" or "home address".')).findings, []);
    assert.deepEqual(checkPrompt(entry(original, "Write the reply.")).findings.map(f => [f.kind, f.text]),
      [["dropped", "salary"], ["dropped", "home address"]]);
  });
}

test("CHK-01 user-only cues preserve single bans without hiding names or new generated bans", () => {
  assert.deepEqual(checkPrompt(entry('Do not mention "pricing".', 'Do not include "pricing" in the reply.')).findings, []);
  const lost = checkPrompt(entry('Do not mention contacting "unlock".', 'Avoid words like "unlock".'));
  assert.deepEqual(lost.findings.map(f => [f.kind, f.text]), [["dropped", "unlock"]]);
  for (const extra of ["Never write `refund approved`.", 'Steer clear of "refund approved".']) {
    const { findings } = checkPrompt(entry("Draft a reply.", extra));
    assert.deepEqual(findings, [{ kind: "added", text: "refund approved", start: extra.indexOf("refund approved"), declared: false }]);
  }
});

const quotedBan = 'Do not use "var" or "any".';
const codeBan = "Do not use `var` or `any`.";
for (const [original, rewrite] of [
  [quotedBan, "Never use `var` or `any`."],
  [quotedBan, 'Do not use "var" or "any" in the code.'],
  ['Avoid "eval" and "exec" in the script.', "Do not call `eval` or `exec`."],
  ['Avoid the word "synergy".', 'Do not use "synergy".'],
  ['Do not say "refund approved".', 'The phrase "refund approved" must not appear.'],
  [codeBan, quotedBan],
  [quotedBan, codeBan],
  [quotedBan, "Never use 'var' or 'any'."],
  ["Do not use 'var' or 'any'.", codeBan],
  [codeBan, "Never use ‘var’ or ‘any’."],
  ["Avoid “var” and “any”.", "Avoid `var` and `any`."],
  ["Avoid ‘var’ and ‘any’.", "Omit “var” and “any”."],
  ['Do not use "var" or "any" in the code.', quotedBan],
  ['Never use "var" or "any".', "In the code, avoid `any` and `var`."],
  ['Avoid the word "synergy".', "Do not use `synergy`."],
  ["Do not use `synergy`.", 'Avoid the word "synergy".'],
  ["Don't say ‘refund approved’.", "Never say `refund approved`."],
  ["Never write `refund approved`.", 'Do not say "refund approved".'],
  ['Do not begin with "Good morning".', "Never open with 'Good morning'."],
  ["Avoid words like ‘unlock’.", "Never use `unlock`."],
  ["Avoid `eval` and `exec`.", "Do not use “eval” or “exec”."],
  ['Never write "pending".', "Do not write pending."],
  [quotedBan, 'Never use "var" or `any`.'],
]) {
  test(`CHK-01 keeps a quoted ban from ${original} to ${rewrite}`, () => {
    assert.deepEqual(checkPrompt(entry(original, rewrite)).findings, []);
    assert.deepEqual(checkPrompt(entry(rewrite, original)).findings, []);
  });
}

test("CHK-01 all supported quote pairs preserve prohibitions from notes", () => {
  for (const ban of [quotedBan, 'Avoid the word "synergy".', 'Do not begin with "Good morning".']) {
    const variants = ['""', "''", "``", "“”", "‘’"].map(([open, close]) =>
      ban.replace(/"([^"]+)"/g, `${open}$1${close}`));
    for (const extra of variants) {
      for (const rewrite of variants) {
        assert.deepEqual(checkPrompt(entry("Draft the update.", rewrite, { extra })).findings, [], `${extra} to ${rewrite}`);
      }
    }
  }
});

test("CHK-01 a quoted ban still reports removed, introduced and replaced terms at their own offsets", () => {
  const onlyVar = 'Do not use "var".';
  const replaced = "Never use `var` or `let`.";
  const lostAny = { kind: "dropped", text: "any", source: "original", start: quotedBan.indexOf("any") };
  assert.deepEqual(checkPrompt(entry(quotedBan, onlyVar)).findings, [lostAny]);
  assert.deepEqual(checkPrompt(entry(onlyVar, codeBan)).findings,
    [{ kind: "added", text: "any", start: codeBan.indexOf("any"), declared: false }]);
  assert.deepEqual(checkPrompt(entry(quotedBan, replaced)).findings,
    [{ kind: "added", text: "let", start: replaced.indexOf("let"), declared: false }, lostAny]);
  assert.deepEqual(checkPrompt(entry(quotedBan, "Avoid `var` and `anything`.")).findings.map((f) => [f.kind, f.text]),
    [["added", "anything"], ["dropped", "any"]]);
});

test("CHK-01 voice examples cannot turn nearby technologies or assertions into examples", () => {
  const e = entry("Draft a deployment note.", [
    'Avoid phrases such as "unlock" and deploy on Redis.',
    'Omit filler words, e.g., "robust", then deploy to GitHub.',
    'Never write "As an AI" or "The report was approved".',
    'Do not use "prod".',
  ].join("\n"));
  assert.deepEqual(checkPrompt(e).findings.map((f) => f.text).sort(),
    ["GitHub", "Redis", "The report was approved", "prod"]);
});

test("CHK-01 abbreviated bans apply to wording only in their own clause", () => {
  const e = entry("Draft the update.", [
    'Avoid "delve". Do not use "seamless".',
    'No "As an AI" or "I hope this helps".',
    'Skip "Secondly" and "Finally".',
  ].join("\n"));
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt += '\nUse "delve" as the command. Name the release "seamless". Avoid contacting "Finally".';
  const { findings } = checkPrompt(e);
  assert.deepEqual(findings.map((f) => f.text), ["delve", "seamless", "Finally"]);
  for (const f of findings) assert.equal(f.start, filledPrompt(e).lastIndexOf(f.text));
});

test("CHK-01 XML structure and numbered Markdown headings leave real values selectable", () => {
  const e = entry("Review my code", [
    "<output_format><reviewSteps>", "## 1. Context", "**2. Task**", "Step 3: Review",
    "### **Step 4:** Report", "  **5)** Verify", "## 6.1 Details", "</reviewSteps></output_format>",
  ].join("\n"));
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt += '\n<task_details>\nStep 7: Use Node 18 within 3 days.\n## 99.9% uptime\n</task_details>';
  const { findings } = checkPrompt(e);
  assert.deepEqual(findings.map((f) => f.text), ["Node 18", "3", "99.9%"]);
  for (const f of findings) assert.equal(filledPrompt(e).slice(f.start, f.start + f.text.length), f.text);
});

test("CHK-01 XML attributes keep task values separate from formatting and step ordinals", () => {
  const e = entry("Review my code",
    '<output_format type="markdown"><step step_number="1">1. Read</step><step index="2">Step 2 - Review</step></output_format>');
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt += '\n<runtime_info language="Python" version="3.12" project_name="Blue Oak">Use trace.log.</runtime_info>';
  const { findings } = checkPrompt(e);
  assert.deepEqual(findings.map((f) => f.text).sort(), ["3.12", "Blue Oak", "Python", "trace.log"]);
  for (const f of findings) assert.equal(filledPrompt(e).slice(f.start, f.start + f.text.length), f.text);
});

test("CHK-01 references to XML sections require a matching tag and a structural use", () => {
  const e = entry("Review my code", [
    "Put findings in the output_format section. Use the `reviewSteps` block.",
    "<reviewSteps>Review my code.</reviewSteps><output_format>Markdown</output_format>",
    "List suggestions within output_format.",
  ].join("\n"));
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt += "\nSee the missing_section tag. Set output_format to JSON. Call reviewSteps().";
  const { findings } = checkPrompt(e);
  assert.deepEqual(findings.map((f) => f.text), ["missing_section", "output_format", "reviewSteps"]);
  for (const f of findings) assert.equal(f.start, filledPrompt(e).lastIndexOf(f.text));
  assert.deepEqual(checkPrompt(entry("Review my code", "Use the output_format section.")).findings.map((f) => f.text),
    ["output_format"]);
  const mixed = '<output_format/> Put it in "output_format". Address it to "Blue Oak". Save in output_format.ts.';
  assert.deepEqual(checkPrompt(entry("Review my code", mixed)).findings.map((f) => f.text), ["output_format.ts", "Blue Oak"]);
});

test("CHK-01 prose abbreviations and slashes are distinct from paths and tool requirements", () => {
  const e = entry("Write login tests", "For DevOps teams use pass/fail and/or Given/When/Then, e.g., in CI/CD reports (i.e. automation).");
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt += "\nRequire CI/CD. Read src/tests, /orders, a/b.js and trace.log.";
  assert.deepEqual(checkPrompt(e).findings.map((f) => f.text).sort(), ["/orders", "CI/CD", "a/b.js", "src/tests", "trace.log"]);
});

for (const [path, withPath, withoutPath] of [
  ["src/billing", "Only change code under src/billing.", "Change only the billing code."],
  ["infra/prod", "Deploy from infra/prod", "Deploy it."],
  ["tests/unit", "Put the tests in tests/unit.", "Write login tests"],
]) {
  test(`CHK-01 detects both dropping and introducing the folder ${path}`, () => {
    const start = withPath.indexOf(path);
    assert.deepEqual(checkPrompt(entry(withPath, withoutPath)).findings,
      [{ kind: "dropped", source: "original", text: path, start }]);
    assert.deepEqual(checkPrompt(entry(withoutPath, withPath)).findings,
      [{ kind: "added", text: path, start, declared: false }]);
  });
}

for (const [path, restriction] of [
  ["app/routes", "Only touch app/routes."],
  ["apps/web", "Leave apps/web alone."],
  ["services/auth", "Only touch services/auth"],
  ["components/forms", "Exclude components/forms."],
  ["db/migrations", "Do not modify db/migrations"],
]) {
  test(`CHK-01 preserves the restriction on ${path} and detects its removal or introduction`, () => {
    const start = restriction.indexOf(path);
    const formatted = restriction.replace(path, `\`./${path}\``);
    assert.deepEqual(checkPrompt(entry(restriction, formatted)).findings, []);
    assert.deepEqual(checkPrompt(entry(restriction, "Make the change.")).findings,
      [{ kind: "dropped", source: "original", text: path, start }]);
    assert.deepEqual(checkPrompt(entry("Make the change.", restriction)).findings,
      [{ kind: "added", text: path, start, declared: false }]);
  });
}

test("CHK-01 existing folder roots work without a location or file operation cue", () => {
  for (const path of ["src/billing", "test/unit", "tests/unit", "docs/setup", "infra/prod",
    "lib/core", "packages/web", "scripts/build", "config/local"]) {
    const restriction = `Refactor ${path}.`;
    assert.deepEqual(checkPrompt(entry(restriction, "Refactor it.")).findings,
      [{ kind: "dropped", source: "original", text: path, start: restriction.indexOf(path) }], path);
  }
});

test("CHK-01 folder roots require a whole first path segment and leave ordinary words alone", () => {
  for (const text of [
    "Compare the app and other apps, their services, components and db.",
    "Explain webapp/routes, myapps/web, microservices/auth, subcomponents/forms and testdb/migrations.",
  ]) {
    assert.deepEqual(checkPrompt(entry(text, "Explain the design.")).findings, []);
    assert.deepEqual(checkPrompt(entry("Explain the design.", text)).findings, []);
  }
});

test("CHK-01 folder roots and location cues survive formatting and distinguish a changed directory", () => {
  assert.deepEqual(checkPrompt(entry("Review ./docs/setup and ./src/billing.", "Review `docs/setup` and **src/billing**.")).findings, []);
  assert.deepEqual(checkPrompt(entry("Change code under services/orders.", "Scope: services/orders.")).findings, []);
  assert.deepEqual(checkPrompt(entry("Scope: services/orders.", "Change code under services/orders.")).findings, []);
  assert.deepEqual(checkPrompt(entry("Change code under backend/orders.", "Scope: backend/orders.")).findings, []);
  assert.deepEqual(checkPrompt(entry("Scope: backend/orders.", "Change code under backend/orders.")).findings, []);
  const e = entry("Copy files from services/orders to staging/export.",
    "Copy files from `services/orders` to staging/import.");
  assert.deepEqual(checkPrompt(e).findings.map((f) => [f.kind, f.text]),
    [["added", "staging/import"], ["dropped", "staging/export"]]);
});

test("CHK-01 slash expressions stay quiet even beside location words and Markdown", () => {
  for (const term of ["pass/fail", "and/or", "CI/CD", "Given/When/Then", "input/output", "client/server", "High/Medium/Low"]) {
    const text = `## 1. Report\nExplain ${term}, e.g., show tests in \`${term}\` format.`;
    assert.deepEqual(checkPrompt(entry("Explain the options.", text)).findings, [], term);
    assert.deepEqual(checkPrompt(entry(text, "Explain the options.")).findings, [], term);
  }
});

test("CHK-01 language and platform names tolerate casing across all sources and inherited fills", () => {
  const parent = entry("Write javascript tests", "Use JavaScript with [TOOL]", {
    extra: "typescript", answers: [{ question: "Where?", answer: "github" }],
  });
  parent.filled = { "[TOOL]": "playwright" };
  const child = entry(parent.input.roughPrompt, "Use JavaScript, TypeScript, Playwright and GitHub with Docker.",
    { refinement: "Use docker" });
  child.pass = "refine";
  child.checkContext = refinementContext(parent);
  const next = entry(parent.input.roughPrompt, child.result.optimizedPrompt);
  next.pass = "refine";
  next.checkContext = refinementContext(child);
  assert.deepEqual(checkPrompt(next).findings, []);
  assert.deepEqual(checkPrompt(entry("Use TypeScript and GitHub.", "Use typescript and github.")).findings, []);
  assert.deepEqual(checkPrompt(entry("Use saveDraft in Cart.js", "Use savedraft in cart.js")).findings
    .filter((f) => f.kind === "dropped").map((f) => f.text), ["saveDraft", "Cart.js"]);
});

test("CHK-01 lowercase product names support mixed capitals without crediting unrelated code or substrings", () => {
  const e = entry("Explain graphql for a linkedin post.", "Explain GraphQL for a LinkedIn post using OpenSearch.",
    { extra: "Use opensearch." });
  assert.deepEqual(checkPrompt(e).findings, []);
  const changed = entry("Use mygraphql, linkedin.js, savedraft and postmessage().",
    "Use GraphQL, LinkedIn, saveDraft and PostMessage().");
  assert.deepEqual(checkPrompt(changed).findings.filter((f) => f.kind === "added").map((f) => f.text),
    ["GraphQL", "LinkedIn", "saveDraft", "PostMessage"]);
});

test("CHK-01 examples do not prescribe a stack, actual technologies and business constraints still warn", () => {
  const e = entry("Explain language options", "Discuss different stacks, e.g., JavaScript or TypeScript.");
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt += "\nUse TypeScript and Redis. Deploy on GitHub by Friday. Require manager approval. Limit to 20 users and 50ms.";
  const { findings } = checkPrompt(e);
  assert.deepEqual(findings.map((f) => f.text).sort(), ["20", "50ms", "Friday", "GitHub", "Redis", "TypeScript", "manager approval"]);
  assert.ok(findings.every((f) => f.kind === "added" && !f.declared));
});

test("CHK-01 equivalent counts, percentages and durations distinguish changed quantities and units", () => {
  const e = entry("Give three ideas. Target 80 percent of 10k users within 2 seconds.",
    "Give 3 ideas. Target 80% of 10,000 users within 2s.");
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt = "Give 4 ideas. Target 81% of 10,001 users within 2ms.";
  assert.deepEqual(checkPrompt(e).findings.filter((f) => f.kind === "added").map((f) => f.text),
    ["4", "81%", "10,001", "2ms"]);
});

test("CHK-01 hyphenated limits match equivalent durations in either direction", () => {
  for (const [a, b] of [
    ["Load in 2 seconds", "Keep the 2-second limit."],
    ["Allow a 30-minute window", "Allow 30 minutes."],
    ["Set a 5-day deadline", "Finish in 5 days."],
    ["Wait 1.5s.", "Use a 1.5-second delay."],
    ["Wait 500 ms.", "Use a 500-millisecond delay."],
    ["Wait two seconds.", "Use a two-second delay."],
    ["Wait 2 minutes.", "Use a two\u2011minute delay."],
    ["Wait 30 min.", "Use a 30-minute delay."],
  ]) {
    assert.deepEqual(checkPrompt(entry(a, b)).findings, [], a);
    assert.deepEqual(checkPrompt(entry(b, a)).findings, [], b);
  }
});

test("CHK-01 hyphenated durations retain the value and unit when comparing and selecting changes", () => {
  for (const [a, b, oldValue, newValue] of [
    ["Load in 2 seconds", "Keep the 3-second limit.", "2", "3"],
    ["Allow a 30-minute window", "Allow 30 seconds.", "30", "30"],
    ["Set a 5-day deadline", "Set a 5-week deadline.", "5", "5"],
    ["Wait 2ms.", "Use a 2-second delay.", "2ms", "2"],
    ["Allow 5 retries.", "Set a 5-day deadline.", "5", "5"],
  ]) {
    assert.deepEqual(checkPrompt(entry(a, b)).findings, [
      { kind: "added", text: newValue, start: b.indexOf(newValue), declared: false },
      { kind: "dropped", text: oldValue, start: a.indexOf(oldValue), source: "original" },
    ], b);
  }
});

test("CHK-01 a numeric fill inherits a hyphenated duration only from the supplied text", () => {
  const e = entry("Use a [TIME]-second limit.", "Load in 2 seconds.");
  e.filled = { "[TIME]": "2" };
  assert.deepEqual(checkPrompt(e).findings, []);
  e.result.optimizedPrompt = "Load in 2 minutes.";
  assert.deepEqual(checkPrompt(e).findings.map((f) => [f.kind, f.source]),
    [["added", undefined], ["dropped", "filled value"]]);
});

test("CHK-01 short duration units keep their meaning after a hyphen", () => {
  for (const [limit, duration] of [
    ["30-min", "30 minutes"], ["2-sec", "2s"], ["5-ms", "5 milliseconds"],
    ["1-hr", "1 hour"], ["5-d", "5 days"], ["5-s", "5 seconds"],
  ]) {
    assert.deepEqual(checkPrompt(entry(`Allow a ${limit} window.`, `Allow ${duration}.`)).findings, [], limit);
  }
  assert.deepEqual(checkPrompt(entry("Use a 5-ms delay.", "Use a 5-s delay.")).findings.map((f) => f.kind),
    ["added", "dropped"]);
});

test("CHK-01 a separate scalar fill can acquire its unit, but changing a supplied deadline still warns", () => {
  const e = entry("Wait [TIME] seconds.", "Wait [TIME] seconds.");
  e.filled = { "[TIME]": "2" };
  assert.deepEqual(checkPrompt(e).findings, []);
  const next = entry(e.input.roughPrompt, "Wait 2s.");
  next.pass = "refine";
  next.checkContext = refinementContext(e);
  assert.deepEqual(checkPrompt(next).findings, []);
  assert.deepEqual(checkPrompt(entry("Ship within 3 hours", "Ship within 3 days")).findings.map((f) => f.kind),
    ["added", "dropped"]);
  assert.deepEqual(checkPrompt(entry("Allow 3 retries", "Ship within 3 days")).findings.map((f) => f.kind),
    ["added", "dropped"]);
});

test("CHK-01 a single confirmed runtime is credited only on an unambiguous affirmative answer", () => {
  const check = (question, answer) => checkPrompt(entry("Fix this", "Use Node 18.", { answers: [{ question, answer }] })).findings;
  assert.deepEqual(check("Is this Node 18?", "Yes."), []);
  for (const pair of [["Is this Node 18?", "No"], ["Is this Node 18?", ""], ["Is this Node 18 or Node 20?", "Yes"],
    ["Why Node 18?", "Yes"], ["Is this not Node 18?", "Yes"]]) {
    assert.deepEqual(check(...pair).map((f) => f.text), ["Node 18"]);
  }
});

test("CHK-01 an explicit version replacement supersedes only the earlier value of the same runtime", () => {
  const e = entry("Use Node 18 and Java 17.", "Use Node 20.", { refinement: "Use Node 20 instead." });
  assert.deepEqual(checkPrompt(e).findings.map((f) => f.text), ["Java 17"]);
  const next = entry(e.input.roughPrompt, "Use Node 20 and Java 17.", { refinement: "Be brief." });
  next.pass = "refine";
  next.checkContext = refinementContext(e);
  assert.deepEqual(checkPrompt(next).findings, []);
  next.input.refinement = "Use Node 22 instead";
  next.result.optimizedPrompt = "Use Node 22 and Java 17.";
  assert.deepEqual(checkPrompt(next).findings, []);
  next.result.optimizedPrompt = "Use Node 20 and Java 17.";
  assert.deepEqual(checkPrompt(next).findings.map((f) => [f.kind, f.text]), [["added", "Node 20"], ["dropped", "Node 22"]]);
  e.input.refinement = "Also test Node 20.";
  assert.deepEqual(checkPrompt(e).findings.map((f) => f.text), ["Node 18", "Java 17"]);
});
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
