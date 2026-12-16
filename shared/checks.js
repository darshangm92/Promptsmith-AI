// CHK-01: local, literal checks. Locations are UTF-16 offsets in the displayed
// text so the panel can select a finding even after values have been filled.
import { findBrackets } from "./placeholders.js";
import { filledPrompt, placeholderRegex } from "./result.js";

/** CHK-01: snapshot only user input. Older refinements need a walk up the Library. */
export function refinementContext(parent, history = []) {
  const records = [];
  const seen = new Set();
  let current = parent;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const { extra, answers, refinement } = current.input || {};
    records.push({ extra, answers, refinement, filled: current.filled });
    if (current.pass !== "refine") return { records, complete: true };
    if (current.checkContext) {
      return { records: records.concat(current.checkContext.records), complete: current.checkContext.complete };
    }
    current = current.parentId && history.find((e) => e.id === current.parentId);
  }
  // A deleted parent (or a cycle) makes attribution unsafe even on later refinements.
  return { records, complete: false };
}

// CHK-01: hide placeholders and list markers without moving the following text.
function mask(text, spans) {
  let out = "";
  let last = 0;
  for (const { start, end } of spans) {
    out += text.slice(last, start) + " ".repeat(end - start);
    last = end;
  }
  return out + text.slice(last);
}

// Prefer a whole URL, path or version over its component names and numbers.
// Avoid treating ordinary prose, apostrophes and Markdown punctuation as names.
const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
const PATH_RE = /(?<![\w/<])(?:[A-Za-z]:[\\/]|\.{1,2}\/|~\/|\/|[\w.-]+[\\/])[\w.@/-][\w.@/\\-]*/g;
const VERSION_RE = /\b(?:Node(?:\.js)?|Python|Java|React|TypeScript|PostgreSQL|Go|Ruby|Chrome|Playwright|Kubernetes)\s+v?\d+(?:\.\d+)*\b/gi;
const IDENTIFIER_RE = /\b[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+\b|\b[A-Za-z_$][\w$]*(?=\()|\b\w*_\w+\b|\b[A-Za-z]*[a-z][A-Z]\w*\b/g;
const NUMBER_RE = /(?<!\w)(?:v|[-+])?\d+(?:,\d{3})*(?:\.\d+)*(?:%|ms\b|s\b|[KMG]i?B\b|\b)/gi;
const QUOTED_RE = /"([^"\n]{1,100})"|“([^”\n]{1,100})”|(?<!\w)'([^'\n]{1,100})'(?!\w)|‘([^’\n]{1,100})’|`([^`\n]{1,100})`/g;

function keyFor(text) {
  return text.replace(/^v(?=\d)/i, "").replace(/(?<=\d),(?=\d)/g, "")
    .replace(/^node\.js /i, "Node ").replace(/ v(?=\d)/i, " ");
}

/** CHK-01: index facts once per source. Keep the first position of a repeated fact. */
function indexFacts(text) {
  const facts = new Map();
  const plain = text.replace(/^[ \t]*(?:\d+[.)]|\(\d+\))(?=\s)/gm, (s) => " ".repeat(s.length));
  let remaining = plain;
  for (const re of [URL_RE, PATH_RE, VERSION_RE, IDENTIFIER_RE, QUOTED_RE, NUMBER_RE]) {
    const spans = [];
    for (const match of remaining.matchAll(re)) {
      const quoted = re === QUOTED_RE;
      const value = quoted ? match.slice(1).find(Boolean).trim() : match[0].replace(/[.,;:!?)\]}]+$/, "");
      if (!value || (quoted && !/^[\p{L}\w .-]+$/u.test(value))) continue;
      const start = match.index + match[0].indexOf(value);
      if (quoted && (plain.slice(start, start + value.length) !== value || !/\p{L}/u.test(value))) continue;
      const key = keyFor(value);
      if (!facts.has(key)) facts.set(key, { text: value, start, quoted });
      spans.push({ start, end: start + value.length });
    }
    if (spans.length) remaining = mask(remaining, spans);
  }
  return { facts, plain };
}

// A name may gain or lose quotation marks in a faithful rewrite.
function contains(index, key, fact) {
  if (index.facts.has(key)) return true;
  if (!fact.quoted) return false;
  let at = index.plain.indexOf(fact.text);
  while (at !== -1) {
    if (!/\w/.test(index.plain[at - 1] || "") && !/\w/.test(index.plain[at + fact.text.length] || "")) return true;
    at = index.plain.indexOf(fact.text, at + 1);
  }
  return false;
}

/** CHK-01: compare the visible result to the user's words, never to Lyra's questions or previous output. */
export function checkPrompt(entry, history = []) {
  const findings = [];
  const rough = entry.input?.roughPrompt || "";
  const sources = [{ source: "original", text: mask(rough, findBrackets(rough)) }];
  const { records, complete } = refinementContext(entry, history);
  for (const record of records) {
    if (record.extra) sources.push({ source: "notes", text: record.extra });
    for (const [i, a] of (record.answers || []).entries()) {
      if (a.answer) sources.push({ source: `answer ${i + 1}`, text: a.answer });
    }
    if (record.refinement) sources.push({ source: "refinement", text: record.refinement });
    for (const value of Object.values(record.filled || {})) {
      if (value) sources.push({ source: "filled value", text: value });
    }
  }

  const prompt = filledPrompt(entry);
  const holes = [];
  const unique = new Set();
  for (const m of prompt.matchAll(placeholderRegex(entry.result?.placeholders))) {
    holes.push({ start: m.index, end: m.index + m[0].length });
    if (!unique.has(m[0])) findings.push({ kind: "unfilled", text: m[0], start: m.index });
    unique.add(m[0]);
  }
  const body = mask(prompt, holes);
  const result = indexFacts(body);
  const indexed = sources.map(({ source, text }) => ({ source, ...indexFacts(text) }));
  if (complete) {
    const defaults = indexFacts((entry.result?.assumptions || []).join("\n"));
    for (const [key, fact] of result.facts) {
      if (!indexed.some((s) => contains(s, key, fact))) {
        findings.push({ kind: "added", text: fact.text, start: fact.start, declared: contains(defaults, key, fact) });
      }
    }
  }
  const dropped = new Set();
  for (const { source, facts } of indexed) {
    for (const [key, fact] of facts) {
      if (!dropped.has(key) && !contains(result, key, fact)) {
        findings.push({ kind: "dropped", source, text: fact.text, start: fact.start });
        dropped.add(key);
      }
    }
  }
  for (const re of [/\bthink[\s-]+step[\s-]+by[\s-]+step\b/gi, /\b(?:CRITICAL|MUST|IMPORTANT|NEVER|ALWAYS|REQUIRED|MANDATORY)\b/g]) {
    for (const m of body.matchAll(re)) findings.push({ kind: "style", text: m[0], start: m.index });
  }
  return { findings, complete };
}
