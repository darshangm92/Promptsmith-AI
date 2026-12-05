// Prompt Health analyzer: a local heuristic score (0-100) for how complete a prompt is.
// Runs on every keystroke and on both sides of an optimization. No API call, no chrome.* use.
// Placeholders ([paste code]) are found by shared/placeholders.js and never count toward a signal.

import { findBrackets, stripBrackets, emptyScaffolds } from "./placeholders.js";

const VERB_RE = /\b(write|create|generate|build|implement|explain|review|refactor|debug|fix|design|analy[sz]e|summari[sz]e|convert|translate|test|draft|plan|compare|optimi[sz]e|document|outline|migrate|evaluate|investigate|propose|automate|rewrite|improve|break|rank|prepare|triage|stabili[sz]e|prioriti[sz]e|pick|choose|select|find|turn)\b/i;
// A clause ends at . ; ! ? followed by a space or the end, or at a newline. "3.5.0" stays in one clause.
const CLAUSE_END = /[.;!?](?=\s|$)|\n/;
const SUCCESS_RE = /\b(so that|goal|objective|success|in order to|outcome|acceptance criteria|definition of done|done means|done when|should (be able|result|pass|return))\b|\btarget:/i;
const CONTEXT_RE = /\b(context|background|we are|we're|(our|my) (app|team|project|codebase|product|system|api|service|company)|currently|existing|legacy|project|codebase|repo|stack|environment|version \d+|tables and columns|in production|production (issue|incident|outage)|staging|pull requests?|(this|next|last|the) (sprint|release))\b|\busing (react|node|java|python|typescript|playwright|selenium|cypress|spring|django|\.net|salesforce|aws|azure|gcp|kubernetes|docker)\b/i;
const FORMAT_RE = /\b(format|bullets|table|json|yaml|markdown|csv|xml|numbered|sections?|headings?|code block|diff|patch|template|schema|word count|for each|list|steps|checklist|matrix|per|estimate|timeline|gherkin|given \/ when \/ then|given\/when\/then|as a \/ i want \/ so that|one page|one-page|in one (line|sentence|paragraph))\b|\bunder \d+|\b\d+ (words|lines|sentences|paragraphs|bullets|items|steps)\b|\b(top )?\d+ ([a-z-]+ ){0,2}(actions?|items?|alternatives?|options?|ideas?|reasons?|risks?|scenarios?|questions?)\b/i;
const CONSTRAINT_RE = /\b(must|must not|should not|do not|don't|avoid|only|never|at most|at least|no more than|limit|without|exclude|ensure|required?|mandatory|include|cover|prioriti[sz]e|flag|no change in|constraints?|thresholds?)\b/i;
const ROLE_RE = /\b(you are|you're|act as|persona)\b|\brole:|\b(as|like) an? (expert|senior|experienced|seasoned|professional|lead|principal|staff)\b/i;
const AUDIENCE_RE = /\b(audience|readers?)\b|\b(for|to) (a |an |the |my |our )?(beginners|developers|engineers|managers|stakeholders|non-technical stakeholders|team|juniors|seniors|executives|leadership|product owners?|testers|qa|non-technical|clients|customers|students|end users|reviewers|architects)\b/i;

/**
 * HLT-02: a content list ("Cover the approach, risks and a rollout plan", "summary: results, risks, plan")
 * names what the output must include, which CO-STAR counts as Response format. True for a clause with
 * 3 or more items after cover/include, or after a colon that follows a task verb ("Review this code: bugs,
 * security and performance"). A colon after a plain label ("Team capacity: 5 people, ...") is supplied data.
 */
export function hasContentList(text) {
  for (const clause of String(text).toLowerCase().split(CLAUSE_END)) {
    const colon = clause.indexOf(":");
    const lead = clause.search(/\b(cover|covering|include|including)\b/);
    const at = lead >= 0 ? lead : colon >= 0 && VERB_RE.test(clause.slice(0, colon)) ? colon + 1 : -1;
    if (at < 0) continue;
    const items = clause.slice(at).split(/,|\band\b/).map((s) => s.trim()).filter((s) => /[a-z]/.test(s));
    if (items.length >= 3) return true;
  }
  return false;
}

/** HLT-02: material pasted under the request (a paragraph after a blank line) is context the model can use. */
export function hasSuppliedMaterial(text) {
  return String(text)
    .split(/\n\s*\n/)
    .slice(1)
    .some((block) => {
      const lines = block.split("\n").filter((l) => l.trim()).length;
      return lines >= 3 || countWords(block) >= 12;
    });
}

// Scenario and coverage words. A list of 3 or more of them ("functional, negative, boundary") is a constraint.
const COVERAGE_WORDS = new Set([
  "functional", "negative", "boundary", "integration", "edge", "happy", "error", "errors", "security",
  "performance", "regression", "unit", "smoke", "accessibility", "valid", "invalid", "auth", "load",
  "stress", "unicode", "empty", "nulls", "null", "positive", "exploratory", "usability", "e2e",
]);

/** HLT-02: true when the text lists 3 or more coverage words separated by commas (and a final and/or). */
export function hasCoverageList(text) {
  // Split into clauses, then into list items. Plain splits only: this runs on every keystroke.
  for (const clause of String(text).toLowerCase().split(CLAUSE_END)) {
    if (!clause.includes(",")) continue;
    const items = clause.split(/,|\band\b|\bor\b/);
    const hits = items.filter((item) => item.split(/[^a-z0-9]+/).some((w) => COVERAGE_WORDS.has(w)));
    if (hits.length >= 3) return true;
  }
  return false;
}

const has = (re) => (text) => (re.test(text) ? 1 : 0);

export const SIGNALS = Object.freeze([
  {
    key: "role", chip: "Role", name: "Role", weight: 10,
    test: has(ROLE_RE),
    tip: 'Give the AI a role, e.g. "You are a senior SDET who writes Playwright tests".',
  },
  {
    key: "context", chip: "C", name: "Context", weight: 16,
    test: (text, words) => (CONTEXT_RE.test(text) || hasSuppliedMaterial(text) ? 1 : words >= 40 ? 0.5 : 0),
    tip: "Add context: project, tech stack, what exists today and why you need this.",
  },
  {
    key: "objective", chip: "O", name: "Objective", weight: 18,
    test: (text) => (VERB_RE.test(text) ? 0.6 : 0) + (SUCCESS_RE.test(text) ? 0.4 : 0),
    tip: "State the task with a clear verb and what a good result looks like.",
  },
  {
    key: "style", chip: "S", name: "Style", weight: 7,
    test: has(/\b(style|structured|step-by-step|step by step|bullet(ed)?|narrative|analytical|concise|detailed|brief|technical spec|in-depth|high-level|plain english|short|lightweight)\b/i),
    tip: "Pick a style: step-by-step, technical spec, bulleted brief, narrative.",
  },
  {
    key: "tone", chip: "T", name: "Tone", weight: 5,
    test: has(/\b(tone|formal|informal|casual|friendly|professional|confident|direct|warm|neutral|empathetic|persuasive|playful|constructive|blameless)\b/i),
    tip: "Name the tone: direct, formal, friendly, confident.",
  },
  {
    key: "audience", chip: "A", name: "Audience", weight: 10,
    test: has(AUDIENCE_RE),
    tip: "Say who reads the output: junior devs, reviewers, execs, end users.",
  },
  {
    key: "format", chip: "R", name: "Response format", weight: 14,
    test: (text) => (FORMAT_RE.test(text) || hasContentList(text) ? 1 : 0),
    tip: "Define the output format: sections, table, JSON, code block, length.",
  },
  {
    key: "constraints", chip: "Rules", name: "Constraints", weight: 12,
    test: (text) => (CONSTRAINT_RE.test(text) || hasCoverageList(text) ? 1 : 0),
    tip: "Add constraints: what to avoid, limits, versions, edge cases to handle.",
  },
  {
    key: "examples", chip: "Ex", name: "Examples", weight: 8,
    test: has(/\b(examples?|for instance|sample|such as)\b|e\.g\.|```|\binput:|\boutput:/i),
    tip: "Show an example input or output so the model can copy the pattern.",
  },
]);

/** Value for a signal that has only an unfilled scaffold line: partly there, never found. */
export const SCAFFOLD_ONLY_VALUE = 0.25;

/** HLT-02 / Q1: label shown when placeholders are still in the text and the score is under 30. */
export const TEMPLATE_LABEL = "Template: fill the brackets";

export function labelFor(score, words) {
  if (!words) return "Empty";
  if (score < 30) return "Vague";
  if (score < 55) return "Needs work";
  if (score < 75) return "Decent";
  if (score < 90) return "Strong";
  return "Precision";
}

/** Color bucket for a score: good, info, warn or bad. */
export function scoreTone(score) {
  if (score >= 75) return "good";
  if (score >= 55) return "info";
  if (score >= 30) return "warn";
  return "bad";
}

const countWords = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);

/** HLT-01: the "Fill N placeholder(s)" tip. */
export function fillTip(placeholders) {
  const n = placeholders.length;
  return `Fill ${n} placeholder${n === 1 ? "" : "s"}: ${placeholders[0]}`;
}

/**
 * Score a prompt. Returns {score, label, tone, words, tokens, signals, tips, tipKeys, placeholders}.
 * tipKeys[i] is the signal key behind tips[i], or "placeholders" for the fill tip.
 * HLT-01 / HLT-02: placeholders are stripped before signals are tested; words and tokens count the full text.
 */
export function analyzePrompt(input) {
  const text = String(input || "");
  const words = countWords(text);
  const tokens = Math.ceil(text.length / 4);
  if (!words) {
    return {
      score: 0, label: "Empty", tone: "", words: 0, tokens,
      signals: SIGNALS.map(({ test, ...s }) => ({ ...s, value: 0, on: false })),
      tips: [], tipKeys: [], placeholders: [],
    };
  }
  const placeholders = findBrackets(text).map((b) => b.text);
  const { keys: scaffoldOnly, rest } = emptyScaffolds(text);
  const body = stripBrackets(rest).trim();
  const bodyWords = countWords(body);
  const signals = SIGNALS.map(({ test, ...s }) => {
    let value = bodyWords ? Math.min(1, test(body, bodyWords)) : 0;
    if (scaffoldOnly.has(s.key) && value < SCAFFOLD_ONLY_VALUE) value = SCAFFOLD_ONLY_VALUE;
    return { ...s, value, on: value >= 0.5 };
  });
  let raw = signals.reduce((sum, s) => sum + s.weight * Math.min(1, s.value), 0);
  if (bodyWords < 6) raw *= 0.5;
  else if (bodyWords < 12) raw *= 0.8;
  const score = Math.min(100, Math.round(raw));

  const gaps = signals
    .map((s) => ({ s, gap: s.weight * (1 - s.value) }))
    .filter((x) => x.gap > 0)
    .sort((a, b) => b.gap - a.gap)
    .slice(0, placeholders.length ? 2 : 3);
  const tips = gaps.map((x) => x.s.tip);
  const tipKeys = gaps.map((x) => x.s.key);
  if (placeholders.length) {
    tips.unshift(fillTip(placeholders));
    tipKeys.unshift("placeholders");
  }

  const template = placeholders.length > 0 && score < 30;
  return {
    score,
    label: template ? TEMPLATE_LABEL : labelFor(score, words),
    tone: template ? "neutral" : scoreTone(score),
    words, tokens, signals, tips, tipKeys, placeholders,
  };
}
