// Prompt Health analyzer: a local heuristic score (0-100) for how complete a prompt is.
// Runs on every keystroke and on both sides of an optimization. No API call, no chrome.* use.

const VERB_RE = /\b(write|create|generate|build|implement|explain|review|refactor|debug|fix|design|analy[sz]e|summari[sz]e|convert|translate|test|draft|plan|compare|optimi[sz]e|document|outline|migrate|evaluate|investigate|propose|automate|rewrite|improve)\b/i;
const SUCCESS_RE = /\b(so that|goal|objective|success|in order to|outcome|acceptance criteria|definition of done|should (be able|result|pass|return))\b/i;
const CONTEXT_RE = /\b(context|background|we are|we're|our (app|team|project|codebase|product|system|api|service|company)|currently|existing|legacy|project|codebase|repo|stack|environment|version \d+)\b|\busing (react|node|java|python|typescript|playwright|selenium|cypress|spring|django|\.net|salesforce|aws|azure|gcp|kubernetes|docker)\b/i;

const has = (re) => (text) => (re.test(text) ? 1 : 0);

export const SIGNALS = Object.freeze([
  {
    key: "role", chip: "Role", name: "Role", weight: 10,
    test: has(/\b(you are|you're|act as|persona)\b|\brole:|\bas an? (expert|senior|experienced|seasoned|professional|lead|principal|staff)\b/i),
    tip: 'Give the AI a role, e.g. "You are a senior SDET who writes Playwright tests".',
  },
  {
    key: "context", chip: "C", name: "Context", weight: 16,
    test: (text, words) => (CONTEXT_RE.test(text) ? 1 : words >= 40 ? 0.5 : 0),
    tip: "Add context: project, tech stack, what exists today and why you need this.",
  },
  {
    key: "objective", chip: "O", name: "Objective", weight: 18,
    test: (text) => (VERB_RE.test(text) ? 0.6 : 0) + (SUCCESS_RE.test(text) ? 0.4 : 0),
    tip: "State the task with a clear verb and what a good result looks like.",
  },
  {
    key: "style", chip: "S", name: "Style", weight: 7,
    test: has(/\b(style|structured|step-by-step|step by step|bullet(ed)?|narrative|analytical|concise|detailed|brief|technical spec|in-depth|high-level|plain english)\b/i),
    tip: "Pick a style: step-by-step, technical spec, bulleted brief, narrative.",
  },
  {
    key: "tone", chip: "T", name: "Tone", weight: 5,
    test: has(/\b(tone|formal|informal|casual|friendly|professional|confident|direct|warm|neutral|empathetic|persuasive|playful)\b/i),
    tip: "Name the tone: direct, formal, friendly, confident.",
  },
  {
    key: "audience", chip: "A", name: "Audience", weight: 10,
    test: has(/\b(audience|readers?)\b|\bfor (a |an |the |my |our )?(beginners|developers|engineers|managers|stakeholders|team|juniors|seniors|executives|testers|qa|non-technical|clients|customers|students|end users|reviewers|architects)\b/i),
    tip: "Say who reads the output: junior devs, reviewers, execs, end users.",
  },
  {
    key: "format", chip: "R", name: "Response format", weight: 14,
    test: has(/\b(format|bullets|table|json|yaml|markdown|csv|xml|numbered|sections?|headings?|code block|diff|patch|template|schema|word count)\b|\bunder \d+|\b\d+ (words|lines|sentences|paragraphs|bullets|items|steps)\b/i),
    tip: "Define the output format: sections, table, JSON, code block, length.",
  },
  {
    key: "constraints", chip: "Rules", name: "Constraints", weight: 12,
    test: has(/\b(must|must not|should not|do not|don't|avoid|only|never|at most|at least|no more than|limit|without|exclude|ensure|required?|mandatory)\b/i),
    tip: "Add constraints: what to avoid, limits, versions, edge cases to handle.",
  },
  {
    key: "examples", chip: "Ex", name: "Examples", weight: 8,
    test: has(/\b(examples?|for instance|sample|such as)\b|e\.g\.|```|\binput:|\boutput:/i),
    tip: "Show an example input or output so the model can copy the pattern.",
  },
]);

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

export function analyzePrompt(input) {
  const text = String(input || "");
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const tokens = Math.ceil(text.length / 4);
  if (!words) {
    return {
      score: 0, label: "Empty", words: 0, tokens,
      signals: SIGNALS.map(({ test, ...s }) => ({ ...s, value: 0, on: false })),
      tips: [],
    };
  }
  const signals = SIGNALS.map(({ test, ...s }) => {
    const value = Math.min(1, test(trimmed, words));
    return { ...s, value, on: value >= 0.5 };
  });
  let raw = signals.reduce((sum, s) => sum + s.weight * Math.min(1, s.value), 0);
  if (words < 6) raw *= 0.5;
  else if (words < 12) raw *= 0.8;
  const score = Math.min(100, Math.round(raw));
  const tips = signals
    .map((s) => ({ s, gap: s.weight * (1 - s.value) }))
    .filter((x) => x.gap > 0)
    .sort((a, b) => b.gap - a.gap)
    .slice(0, 3)
    .map((x) => x.s.tip);
  return { score, label: labelFor(score, words), words, tokens, signals, tips };
}
