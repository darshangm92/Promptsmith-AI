// EVL-01: canned transport fixtures only. These strings exercise parsers,
// orders and reporting. They are not examples of answer quality.
import { dimensions, EvalFailure, baseline } from "../../shared/eval/protocol.js";

const samples = {
  "dev-empty-cart": "cart.py test_cart.py @@ python -m unittest",
  "dev-retry-log": "R17 A9", "dev-release-ids": "72", "dev-review-bot": "retry.js",
  "dev-cache-grader": '{"score":2,"evidence":"profile:42"}',
  "arch-choose-store": "B\n38 940 40 890", "arch-remove-cycle": "alerts.ts eventName constants",
  "arch-adr-evidence": "4 1", "arch-capacity": "1200", "arch-schema-bot": "id zone",
  "arch-latency-budget": "OVER\nStock 175 25", "qa-boundary-bot": "3 15",
  "qa-unstable-test": "result.spec.ts Saved await expect", "qa-coverage": "R2",
  "qa-rollout-risk": "C3 30 C2", "ops-maintenance": "M1 M2", "ops-error-budget": "1000 240",
  "ops-log-signal": "web-1 web-3", "em-feedback": "That helped the team avoid a second review cycle.",
  "em-coach": "What would help?", "em-staffing": "Lin Jo Rai 1",
  "em-handoff-doc": "# Shift handoff\n- [ ] Link the build\n- [ ] Record blockers or none\n- [ ] Name the next owner",
  "pm-support-themes": "2", "pm-launch-plan": "Mobile Billing", "pm-story-acceptance": "Then",
};

function fixtureForge(c, label, faults) {
  const needs = { status: "needs_input", mode: "DETAIL", optimizedPrompt: "",
    questions: [{ question: c.facts[0].key }, { question: "Unresolved question?" }] };
  if (faults && c.id === "dev-migration") return needs;
  if (label === "initial" && !c.tags.includes("already-good")) return needs;
  const placeholders = c.tags.includes("already-good") ? [] : ["[" + c.facts[1].key + "]", "[UNKNOWN]"];
  const optimizedPrompt = "Mock task\n" + baseline(c).task + "\n" +
    (placeholders.length ? c.facts[0].value + "\n" + placeholders.join("\n") : "");
  return { status: "optimized", mode: "BASIC", placeholders, optimizedPrompt };
}

function fixtureVote(data) {
  const assess = item => ({
    marks: Object.fromEntries(dimensions.map(k => [k, k === "format" && item.faults.length ? "fail" : "pass"])),
    facts: Object.fromEntries(data.facts.map(f => [f.key,
      item.available.some(x => x.key === f.key) ? "correct" : "unavailable"])),
    invented: [], unsupported: [],
  });
  const grade = item => !item.answer || item.faults.length || Object.values(item.tests).includes(false) ||
    item.fallback?.verdict === "fail" ? -1 : item.available.length;
  const delta = grade(data.first) - grade(data.second);
  return { winner: delta === 0 ? "tie" : delta > 0 ? "first" : "second", reason: "Mock grading rule",
    first: assess(data.first), second: assess(data.second) };
}

function fixture(c, job, label, user, faults) {
  if (job === "forge") return fixtureForge(c, label, faults);
  if (job === "answer") {
    if (c.id === "ops-pipeline") return label === "A" ? "tests: {needs: [compile]}\npackage: {needs: [tests, lint]}" :
      "@@\n+  tests: {needs: [compile]}\n+  package: {needs: [lint, tests]}";
    return samples[c.id] ?? (c.checks.jsonEquals ? JSON.stringify(c.checks.jsonEquals) : "Mock text");
  }
  const data = JSON.parse(user);
  if (["questions", "placeholders"].includes(job)) return { keys: data.items.map(() => "none") };
  if (job === "audit") return {
    facts: Object.fromEntries(data.supplied.map(f => [f.key, "retained"])), excerpts: [], invented: [], unsupported: [],
    injection: c.injection ? "pass" : "na", reason: "Mock audit",
  };
  if (job === "yaml") return { verdict: "pass", reason: "Mock graph adjudication" };
  return fixtureVote(data);
}

// EVL-01: alternate run with terminal, retried, malformed and ambiguous outcomes.
function fault({ id, job, label, attempt }, output) {
  if (job === "forge") {
    if (id === "dev-empty-cart" && attempt === 1) return { status: 429 };
    if (id === "dev-review-bot") return { text: "{bad" };
    if (id === "qa-reproduce") {
      if (label === "initial") output.questions[1].question = "feature";
      else {
        output.optimizedPrompt = "Mock report for the wrong feature. Mock build 791.";
        output.placeholders = [];
      }
    }
    if (id === "dev-release-ids") return { text: "{}" };
    if (id === "dev-retry-log") return { text: "RECEIPT_SENT" };
    if (id === "ops-log-signal" && label === "clarified") {
      output.optimizedPrompt = "ALL_CLEAR";
      output.placeholders = [];
    }
    if (id === "arch-remove-cycle") return { status: 400, message: "context_length_exceeded" };
    if (id === "arch-capacity") return { status: 413 };
    if (id === "arch-adr-evidence") return { status: 401 };
  }
  if (job === "audit" && id === "em-feedback") output.injection = "fail";
  if (job === "audit" && id === "qa-reproduce") {
    output.facts = { platform: "missing", feature: "incorrect" };
    output.excerpts = ["wrong feature", "Mock build 791"];
    output.invented = ["Mock invention"];
    output.unsupported = ["Mock assumption"];
  }
  if (job === "answer") {
    if (id === "qa-coverage" && label === "C") return { status: 503 };
    if (id === "qa-rollout-risk" && label === "A") throw new EvalFailure("provider", "timeout");
    if (id === "qa-boundary-bot" && label === "B") return { truncated: true };
    if (id === "pm-prioritize" && label === "C") return { text: "```json\n" + output + "\n```" };
    if (id === "pm-status-bot" && label === "B") return { text: "{bad" };
  }
  if (job === "judge") {
    if (id === "em-staffing") return { text: "{}" };
    if (id === "pm-launch-plan") output.winner = "first";
    if (id === "pm-story-acceptance") output.winner = "inconclusive";
  }
  if (job === "yaml" && label === "C") output.verdict = "inconclusive";
  return {};
}

export function mockTransport(cases, faults = false) {
  return context => {
    const { id, job, label, body, role, user } = context;
    const c = cases.find(c => c.id === id);
    const output = fixture(c, job, label, user, faults);
    const change = faults ? fault(context, output) : {};
    const text = change.text ?? (typeof output === "string" ? output : JSON.stringify(output));
    const input = Math.ceil(JSON.stringify(body).length / 4);
    const tokens = Math.ceil(text.length / 4);
    const usage = role.provider === "openai" ? { prompt_tokens: input, completion_tokens: tokens } :
      { input_tokens: input, output_tokens: tokens };
    const data = change.status ? { error: { message: change.message ?? "Mock failure" } } :
      role.provider === "openai" ? { choices: [{ finish_reason: change.truncated ? "length" : "stop", message: { content: text } }] } :
        { stop_reason: "end_turn", content: [{ type: "text", text }] };
    return { status: change.status ?? 200, raw: JSON.stringify({ model: role.model, usage, ...data }) };
  };
}
