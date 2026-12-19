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

// CHK-01: hide matched spans without moving the following text.
function mask(text, spans) {
  let out = "";
  let last = 0;
  for (const { start, end } of spans) {
    out += text.slice(last, start) + " ".repeat(end - start);
    last = end;
  }
  return out + text.slice(last);
}

// CHK-01: each tag boundary can start a new list. Mask tag and attribute
// names, retaining values unless they describe formatting or list position.
function withoutStructure(text) {
  const blank = (s) => " ".repeat(s.length);
  const tags = new Set();
  return text
    .replace(/<\/?([a-zA-Z_][\w:.-]*)(?:\s[^<>]*)?\/?>/g, (tag, name) => {
      if (!tag.startsWith("</")) tags.add(name);
      const content = tag.slice(0, -1)
        .replace(/^<\/?[\w:.-]+|\/$/g, blank)
        .replace(/\b(?:step[_-]?number|index|position)\s*=\s*["']\d+["']/gi, blank)
        .replace(/\b(?:type|format)\s*=\s*["'](?:markdown|text|xml|json)["']/gi, blank)
        .replace(/(?<=\s)[\w:.-]+\s*=/g, blank);
      return content + "\n";
    })
    // A reference can precede the tag. Keep other uses of the same identifier.
    .replace(/(?<![\w:.-])[a-z_][\w:.-]*\b(?=[`'"”’]?[ \t]+(?:section|tag|block|element)\b)/gi,
      (name) => tags.has(name) ? blank(name) : name)
    .replace(/(\b(?:in|inside|within|under) (?:the )?[`'"“‘]?)([a-z_][\w:.-]*\b)(?=[`'"”’]?(?:[.,:;!?](?=\s|$)|[ \t]*$))/gim,
      (ref, prefix, name) => tags.has(name) ? prefix + blank(name) : ref)
    .replace(/^[ \t>]*(?:#{1,6}[ \t]+)?(?:[-*+][ \t]+)?(?:\*{1,2}|__)?(?:step[ \t]+\d+(?:[:.)]|[ \t]+-)|\d+[.)]|\(\d+\))(?=\s|\*|_|$)/gim, blank)
    .replace(/^[ \t]*#{1,6}[ \t]+\d+(?:\.\d+)+\.?(?=[ \t]+[A-Z])/gm, blank);
}

// Match whole tokens first, so filenames, URLs and versions stay selectable.
const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
const PATH_RE = /(?<![\w/<])(?:[A-Za-z]:[\\/]|\.{1,2}\/|~\/|\/|[\w.-]+[\\/])[\w.@/-][\w.@/\\-]*/g;
const STACK = "Node(?:\\.js)?|Python|Java(?:Script)?|React|TypeScript|PostgreSQL|Ruby|Chrome|Playwright|" +
  "Kubernetes|GitHub|Docker|Redis|MySQL|MongoDB|Rust|Selenium|Cypress|AWS|Azure|GCP";
const VERSION_RE = new RegExp("\\b(" + STACK + String.raw`|Go)[ \t]+(?:version[ \t]+)?v?(\d+(?:\.\d+)*)\b`, "gi");
const TECH_RE = new RegExp("\\b(?:" + STACK + "|CI/CD|DevOps|Go)\\b", "gi");
const IDENTIFIER_RE = /\b[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+\b|\b[A-Za-z_$][\w$]*(?=\()|\b\w*_\w+\b|\b[A-Za-z]*[a-z][A-Z]\w*\b/g;
const NUMBER_RE = /(?<!\w)(?:v|[-+])?\d+(?:,\d{3})*(?:\.\d+)*(?:[ \t]?(?:%|ms\b|s\b|min\b|h\b|d\b|[KMG]i?B\b)|k\b|\b)/gi;
// CHK-01: keep the unit in the comparison key for both "2 seconds" and "2-second".
const DURATION = String.raw`(?:[ \t]+|[-\u2010\u2011])(milliseconds?|seconds?|minutes?|hours?|days?|weeks?|months?|years?|ms|s|secs?|mins?|h|hrs?|d)\b`;
const UNIT_RE = new RegExp(String.raw`^(?:${DURATION}|[ \t]*(percent)\b)`, "i");
const UNITS = { percent: "%", millisecond: "ms", second: "s", sec: "s", minute: "min", hour: "h", hr: "h", day: "d" };
const COUNTS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const COUNT_RE = new RegExp(String.raw`\b(?:${COUNTS.join("|")})\b` +
  String.raw`(?= (?:ideas?|items?|users?|requests?|retries|attempts?|scenarios?|words?|examples?)\b|${DURATION})`, "gi");
const QUOTED_RE = /"([^"\n]{1,100})"|“([^”\n]{1,100})”|(?<!\w)'([^'\n]{1,100})'(?!\w)|‘([^’\n]{1,100})’|`([^`\n]{1,100})`/g;
const DEADLINE_RE = /\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|tomorrow|tonight)\b/gi;
const APPROVAL_RE = /\b(?:(?!(?:require[sd]?|need[sd]?|get|obtain|without|before|after) )[a-z]+[ -])?approval\b/gi;

// CHK-01: bare folders need a recognizable root or filesystem context.
// A preposition alone is weak evidence ("in pass/fail format").
function looksLikePath(value, before) {
  if (/[.\\@\d_-]/.test(value) || value.startsWith("/") || value.endsWith("/")) return true;
  if (/^(?:src|tests?|docs|infra|lib|packages|scripts|config|app|apps|services|components|db)\//.test(value)) return true;
  if (/\b(?:path|file|folder|directory|read|edit|open|update|write to)[: ]+[`'"]?$/i.test(before)) return true;
  if (/^(?:and\/or|pass\/fail|input\/output|client\/server|given\/when\/then|high\/medium\/low)$/i.test(value)) return false;
  return /\b(?:in|under|from|to|into) +[`'"]?$/i.test(before) &&
    /\b(?:files?|folders?|directories|directory|code|tests?|changes?|deploy|copy|move|save|put|write|install|build)\b[^.;!?\n]*$/i.test(before);
}

const WORDING_NOUN = /\b(?:meta-commentary(?: about the writing process)?|transitions?|buzzwords?(?: clusters?)?|filler|clich[ée]s?|phrases?|expressions?|words?|openers?|closings?)$/i;
const WRITING_POSITION = /\b(?:begin(?:ning)?|(?:start|open|end|finish)(?:ing)?|clos(?:e|ing)|sign(?:ing)? off)(?: (?:the|your) \w+)? with$/i;
const DIRECT_BAN = /\b(?:(?:never|do not|don['’]t) (?:write|say|use|include)|avoid(?: using| writing| saying)?|omit|skip|no)$/i;

// CHK-01: remove earlier quotes and list separators, keeping intervening
// actions (e.g. "and address it to") so the cue must be adjacent.
function quoteLead(before) {
  return before.slice(0, -1).replace(QUOTED_RE, "").trimEnd()
    .replace(/[, \t]*(?:\b(?:and|or))?$/i, "").replace(/[ \t:(]+$/, "");
}

// CHK-01: only the quoted object of a wording rule is an example. Keep
// technical literals, quantities and names even when they occur in a list.
function wordingExample(value, before, after, lead) {
  if (/[\d_]/.test(value) || /\p{Lu}/u.test(value.slice(1).replace(/\bAI\b/g, ""))) return false;
  if (value.match(DEADLINE_RE) || value.match(COUNT_RE) || value.match(APPROVAL_RE)) return false;
  if (/^(?:the|our|this|we)\b.*\b(?:is|are|was|were|has|have|will)\b/i.test(value)) return false;

  const prefix = before.slice(0, -1);
  const cue = lead.replace(/,?[ \t]+(?:like|such as|including|for example|e\.g\.)$/i, "");
  if (WORDING_NOUN.test(cue)) {
    return cue !== lead || /\b(?:avoid|no|never|omit|skip|filler|formulaic|buzzword|do not|don['’]t)\b[^.;!?\n]*$/i.test(cue);
  }

  const negative = /\b(?:never|do not|don['’]t|avoid)\b[^.;!?\n]*$/i.test(lead);
  if (negative && WRITING_POSITION.test(lead)) return true;
  if (!DIRECT_BAN.test(lead)) return false;
  // A quoted modifier or argument ("unsafe" mode, "root" for the account)
  // is still part of the task. Accept a list separator or a clause boundary.
  if (/^["'”’] in (?:the |your )?(?:email|reply|response|text|writing)\b/i.test(after)) return true;
  if (/^["'”’][ \t]+(?!and\b|or\b|but\b)\w/i.test(after)) return false;
  if (value.includes(" ")) return true;
  const inList = /["'”’][, \t]*(?:and |or )?$/i.test(prefix) || /^["'”’][, \t]*(?:and |or )?["'“‘]/i.test(after);
  if (/^(?:moreover|furthermore|however|therefore|additionally)$/i.test(value)) return true;
  if (/^\p{Lu}/u.test(value)) return inList && /ly$/.test(value);
  // Use LYRA's single-word examples only to disambiguate a bare ban.
  // Elsewhere the same words can be commands, names or user requirements.
  return inList || /\b(?:write|say|writing|saying)$|\b(?:voice|style|tone):[^.;!?\n]*$/i.test(lead) ||
    /^(?:delve|leverage|robust|seamless|landscape|unlock)$/.test(value);
}

// CHK-01: distinguish examples and generic terminology from stack choices.
function incidentalTechnology(value, before, after) {
  const required = /\b(?:use|using|require[sd]?|implement|enable|set up|configure|enforce|via|with|through|written in)\s+(?:a\s+)?$/i.test(before) ||
    /^\s+(?:is\s+)?(?:required|mandatory|must)\b/i.test(after);
  if (required) return false;
  const example = /(?:\be\.g\.|\bfor example|\bsuch as)[^.;!?\n]{0,100}$/i.exec(before);
  // "Avoid phrases such as ... and deploy on Redis" gives examples of
  // language only. The deployment technology still needs user evidence.
  if (example && !WORDING_NOUN.test(before.slice(0, example.index).replace(/[, \t]+$/, ""))) return true;
  return /^(?:ci\/cd|devops|go)$/i.test(value) || (value.toLowerCase() === "react" && /^\s+to\b/i.test(after));
}

// CHK-01: case-fold product names only, preserving identifier and path case.
function product(name) {
  return name.toLowerCase().replace(/^node\.js$/, "node");
}

// CHK-01: compare amounts in a common notation without changing the selected span.
function amount(value, after) {
  const count = COUNTS.indexOf(value.toLowerCase());
  let n = count < 0 ? value.replace(/^v/i, "").replace(/[, \t]/g, "") : String(count);
  if (/^\d+k$/i.test(n)) n = n.slice(0, -1) + "000";
  const match = UNIT_RE.exec(after);
  if (!match) return n;
  const unit = (match[1] || match[2]).toLowerCase();
  // The s in ms and s is part of the unit, not a plural ending.
  const singular = unit.length > 2 ? unit.replace(/s$/, "") : unit;
  return n + (UNITS[singular] || singular);
}

/** CHK-01: index whole facts before their parts, retaining the first displayed position. */
function indexFacts(text, userInput = false) {
  const facts = new Map();
  const examples = [];
  const slashTerms = new Set();
  const versionNumbers = new Set();
  const products = new Set();
  const numberOnly = /^v?(\d+(?:\.\d+)*)$/i.exec(text.trim())?.[1];
  const plain = withoutStructure(text);
  let remaining = plain;
  for (const re of [URL_RE, PATH_RE, VERSION_RE, TECH_RE, IDENTIFIER_RE, QUOTED_RE, DEADLINE_RE, APPROVAL_RE, NUMBER_RE, COUNT_RE]) {
    const spans = [];
    for (const match of remaining.matchAll(re)) {
      const quoted = re === QUOTED_RE;
      const value = quoted ? match.slice(1).find(Boolean).trim() : match[0].replace(/[.,;:!?)\]}]+$/, "");
      if (!value || (quoted && !/^[\p{L}\w .-]+$/u.test(value))) continue;
      const start = match.index + match[0].indexOf(value);
      const end = start + value.length;
      const before = plain.slice(Math.max(0, start - 240), start);
      const after = plain.slice(end, end + 60);
      if (re === PATH_RE) {
        if (/^ci\/cd$/i.test(value)) continue; // TECH_RE checks explicit requirements.
        if (!looksLikePath(value, before)) {
          // The other side may give the same literal a filesystem context.
          slashTerms.add(value);
          continue;
        }
      }
      if (re === IDENTIFIER_RE && /^(?:[A-Za-z]\.)+[A-Za-z]$/.test(value) && after.startsWith(".")) continue;
      if (quoted && (plain.slice(start, end) !== value || !/\p{L}/u.test(value))) continue;
      let key = value;
      // Only user bans can supply literal evidence across the two keys.
      // Generated code quotes stay checkable even inside a voice instruction.
      const lead = quoted && quoteLead(before);
      const wording = quoted && (userInput || !before.endsWith("`")) && wordingExample(value, before, after, lead);
      const userBan = userInput && quoted && (wording || DIRECT_BAN.test(lead) ||
        /\b(?:do not mention|must not contain|exclude|without|stop using|steer clear of|banned words|forbidden terms)$/i.test(lead) ||
        /\b(?:do not|never|don['’]t) call$/i.test(lead) || /^["'`”’] must not\b/i.test(after));
      if (wording) {
        key = "wording:" + value;
        examples.push({ start, end });
      }
      const version = re === VERSION_RE ? match[2] : null;
      if (version) {
        key = product(match[1]) + " " + version;
        versionNumbers.add(version);
        products.add(product(match[1]));
      }
      if (re === TECH_RE) {
        // Preserve case-sensitive filenames and identifiers such as react.js.
        if (before.endsWith(".") || /^\.\w/.test(after)) continue;
        key = product(value);
        products.add(key);
        if (incidentalTechnology(value, before, after)) {
          spans.push({ start, end });
          continue;
        }
      }
      if (re === PATH_RE) key = value.replace(/^\.\//, "");
      if (re === NUMBER_RE || re === COUNT_RE) key = amount(value, after);
      if (re === DEADLINE_RE) key = value.toLowerCase();
      if (re === APPROVAL_RE) {
        // A request to explain approval is not itself an approval requirement.
        if (!/\b(?:require[sd]?|obtain|need[sd]?|get|before|after|without)\s+$/i.test(before) &&
            !/^\s+(?:is\s+)?(?:required|mandatory)\b/i.test(after)) continue;
        key = value.toLowerCase();
      }
      const runtime = version ? product(match[1]) : null;
      // CHK-01: allow a lowercase spelling of a product like GraphQL, never
      // a case change to a function call, camelCase identifier, file or path.
      const productName = re === IDENTIFIER_RE && /^[A-Z][a-z]+[A-Z][a-zA-Z]*$/.test(value) && !after.startsWith("(");
      if (!facts.has(key)) facts.set(key, {
        text: value, start, quoted, wording, userBan, version, runtime, numberOnly, tech: re === TECH_RE, productName,
      });
      spans.push({ start, end });
    }
    if (spans.length) remaining = mask(remaining, spans);
  }
  const lowercaseWords = new Set(remaining.match(/(?<![\w/])[a-z]+(?![\w/])/g));
  return { facts, plain: mask(plain, examples), slashTerms, products, lowercaseWords, versionNumbers, numberOnly };
}

// CHK-01: a name or prohibition may change quotation style in a faithful rewrite.
function contains(index, key, fact, namedRuntime = false) {
  if (index.facts.has(key) || index.slashTerms.has(key)) return true;
  if (fact.tech && index.products.has(key)) return true;
  if (fact.productName && index.lowercaseWords.has(key.toLowerCase())) return true;
  // A version may be supplied separately, e.g. "18" in a fill or an answer.
  // Do not equate two different named runtimes just because both use 18.
  if (fact.version && namedRuntime && index.numberOnly === fact.version) return true;
  if (fact.numberOnly && index.versionNumbers.has(key)) return true;
  if (!fact.quoted) return false;
  const example = index.facts.get("wording:" + fact.text);
  if (example && (fact.userBan || example.userBan)) return true;
  let at = index.plain.indexOf(fact.text);
  while (at !== -1) {
    if (!/\w/.test(index.plain[at - 1] || "") && !/\w/.test(index.plain[at + fact.text.length] || "")) return true;
    at = index.plain.indexOf(fact.text, at + 1);
  }
  return false;
}

// CHK-01: credit a precise version the user confirmed, never other text
// from a question, a choice between versions or an unanswered suggestion.
function confirmedAnswer({ question, answer }) {
  if (!/^yes[.!]?$/i.test(answer.trim())) return answer;
  const proposed = /^Is this (.+)\?$/i.exec(question?.trim())?.[1];
  if (!proposed) return answer;
  return proposed.match(VERSION_RE)?.[0] === proposed ? proposed : answer;
}

// CHK-01: records are newest first. Only retire an older version for an
// explicit replacement of that same product, never for "also test Node 20".
function indexSources(rough, records) {
  const brackets = findBrackets(rough);
  const sources = [{ source: "original", text: mask(rough, brackets), age: records.length }];
  for (const [age, record] of records.entries()) {
    if (record.extra) sources.push({ source: "notes", text: record.extra, age });
    for (const [i, a] of (record.answers || []).entries()) {
      if (a.answer) sources.push({ source: `answer ${i + 1}`, text: confirmedAnswer(a), age });
    }
    if (record.refinement) sources.push({ source: "refinement", text: record.refinement, age });
    for (const [name, value] of Object.entries(record.filled || {})) {
      if (!value) continue;
      // The number and its unit may come from different user inputs.
      // Only use the unit from the original, never one inferred by the model.
      const hole = brackets.find((b) => b.text === name);
      const unit = hole && /^\d+(?:\.\d+)?$/.test(value) ? UNIT_RE.exec(rough.slice(hole.end))?.[0] : "";
      sources.push({ source: "filled value", text: value + (unit || ""), age });
    }
  }
  const indexed = sources.map(({ source, text, age }) => ({ source, age, ...indexFacts(text, true) }));
  const replacements = new Map();
  for (const s of indexed) {
    if (s.source !== "refinement") continue;
    const replacement = /^use (.+) instead[.!]?$/i.exec(s.plain.trim())?.[1];
    if (!replacement || replacement.match(VERSION_RE)?.[0] !== replacement) continue;
    const [version] = s.facts.values();
    if (!replacements.has(version.runtime)) replacements.set(version.runtime, s.age);
  }
  for (const s of indexed) {
    for (const [key, fact] of s.facts) {
      if (replacements.get(fact.runtime) < s.age) s.facts.delete(key);
    }
  }
  return indexed;
}

/** CHK-01: compare the visible result to the user's words and confirmed facts. */
export function checkPrompt(entry, history = []) {
  const findings = [];
  const rough = entry.input?.roughPrompt || "";
  const { records, complete } = refinementContext(entry, history);
  const indexed = indexSources(rough, records);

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
  if (complete) {
    const defaults = indexFacts((entry.result?.assumptions || []).join("\n"));
    for (const [key, fact] of result.facts) {
      if (fact.wording) continue;
      const namedRuntime = fact.version && indexed.some((s) => s.facts.has(fact.runtime));
      if (!indexed.some((s) => contains(s, key, fact, namedRuntime))) {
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
