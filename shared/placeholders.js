// Placeholder parsing for the Forge box: the only module that decides what a [bracket] placeholder is.
// A placeholder is a standalone bracket token meant for editing ("[paste code]", "[audience]"), not a
// syntax fragment such as arr[i], List[str], [a-z], a Markdown link or a checkbox.
// Also holds the CO-STAR scaffold lines the drafting card inserts. Pure module: no DOM, no chrome.*.

const SPAN_RE = /\[([^[\]\n]{1,80})\]/g;

/** Ranges [start, end) covered by fenced code blocks or inline backtick code. */
function codeRanges(text) {
  const ranges = [];
  const fence = /^[ \t]*(```|~~~)[^\n]*$/gm;
  let open = null;
  let m;
  while ((m = fence.exec(text))) {
    if (!open) open = { start: m.index, marker: m[1] };
    else if (m[1] === open.marker) {
      ranges.push([open.start, m.index + m[0].length]);
      open = null;
    }
  }
  if (open) ranges.push([open.start, text.length]);
  const inline = /`[^`\n]+`/g;
  while ((m = inline.exec(text))) {
    const at = m.index;
    if (!ranges.some(([s, e]) => at >= s && at < e)) ranges.push([at, at + m[0].length]);
  }
  return ranges;
}

/** True for a regex character class such as a-z, A-Za-z0-9, ^abc or \d. */
function looksLikeCharClass(inner) {
  if (/\s/.test(inner)) return false;
  if (inner.startsWith("^") || inner.includes("\\")) return true;
  if (!inner.includes("-")) return false;
  const kind = (c) => (/[a-z]/.test(c) ? "lower" : /[A-Z]/.test(c) ? "upper" : /[0-9]/.test(c) ? "digit" : "");
  for (let i = inner.indexOf("-"); i >= 0; i = inner.indexOf("-", i + 1)) {
    const a = inner[i - 1];
    const b = inner[i + 1];
    if (!a || !b) continue; // a leading or trailing "-" is a literal in a class
    const ascendingRange = kind(a) && kind(a) === kind(b) && a < b;
    // In a class every letter run around a range is at most 2 characters (A-Za-z0-9).
    const left = inner.slice(0, i).split("-").pop();
    const right = inner.slice(i + 1).split("-")[0];
    if (!ascendingRange || left.length > 2 || right.length > 2) return false;
  }
  return true;
}

/** Why a bracket span is not a placeholder, or "" when it is one. Exported for tests. */
export function rejectReason(text, start, end) {
  const inner = text.slice(start + 1, end - 1);
  const before = text[start - 1] || "";
  const after = text[end] || "";
  if (!inner.trim()) return "checkbox";
  if (/^[xX]$/.test(inner)) return "checkbox";
  if (after === "(") return "link";
  if (before === "[" || after === "]") return "nested";
  if (/[\w)\]]/.test(before)) return "identifier";
  if (/^[\d\s,.:-]+$/.test(inner)) return "number";
  if (/^["'{]/.test(inner)) return "literal";
  if (looksLikeCharClass(inner)) return "char-class";
  if (/^[+*?{]/.test(after)) return "char-class";
  return "";
}

/**
 * HLT-01: every editable [placeholder] in the text, in order.
 * Returns [{text, inner, start, end}] where text includes the brackets and end is exclusive.
 */
export function findBrackets(input) {
  const text = String(input || "");
  if (!text.includes("[")) return [];
  const code = codeRanges(text);
  const found = [];
  for (const m of text.matchAll(SPAN_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (code.some(([s, e]) => start >= s && start < e)) continue;
    if (rejectReason(text, start, end)) continue;
    found.push({ text: m[0], inner: m[1], start, end });
  }
  return found;
}

/** HLT-01: the text with every placeholder replaced by a space, so bracket words never count as signals. */
export function stripBrackets(input) {
  const text = String(input || "");
  let out = "";
  let at = 0;
  for (const b of findBrackets(text)) {
    out += text.slice(at, b.start) + " ";
    at = b.end;
  }
  return out + text.slice(at);
}

/** HLT-04: the first placeholder that starts at or after `from` (the caret), or null. */
export function nextBracket(input, from = 0) {
  return findBrackets(input).find((b) => b.start >= from) || null;
}

/** First placeholder range {start, end}, so the panel can select it. */
export function firstBracketRange(input) {
  const b = findBrackets(input)[0];
  return b ? { start: b.start, end: b.end } : null;
}

// ---------- HLT-03 scaffolds ----------

/**
 * One scaffold line per CO-STAR signal key. `label` recognises a line that has only the scaffold label
 * and unfilled brackets left, which counts as "partly there" (never "found").
 */
export const SCAFFOLDS = Object.freeze({
  role: { line: "You are a [role, e.g. senior SDET].", at: "start", label: /you are an?|act as an?|role/ },
  context: { line: "Context: [project, stack, what exists today].", at: "end", label: /context|background/ },
  objective: { line: "Goal: [what a good result looks like].", at: "end", label: /goal|objective/ },
  style: { line: "Style: [step-by-step / technical spec / bulleted brief].", at: "end", label: /style/ },
  tone: { line: "Tone: [direct / formal / friendly].", at: "end", label: /tone/ },
  audience: { line: "Audience: [who reads this].", at: "end", label: /audience/ },
  format: { line: "Output format: [sections / table / JSON / code block], [length].", at: "end", label: /(?:output |response )?format/ },
  constraints: { line: "Constraints: [what to avoid, versions, limits].", at: "end", label: /constraints?|rules/ },
  examples: { line: "Example: [input] -> [expected output].", at: "end", label: /examples?/ },
});

/**
 * HLT-03: add the scaffold line for a signal. Role goes at the start, the rest at the end.
 * Returns {text, select: {start, end}} where select is the line's first placeholder, or null for an unknown key.
 */
export function applyScaffold(input, key) {
  const scaffold = SCAFFOLDS[key];
  if (!scaffold) return null;
  const text = String(input || "");
  let next;
  let lineStart;
  if (scaffold.at === "start") {
    const rest = text.replace(/^\s+/, "");
    next = rest ? `${scaffold.line}\n${rest}` : scaffold.line;
    lineStart = 0;
  } else {
    const head = text.replace(/\s+$/, "");
    next = head ? `${head}\n${scaffold.line}` : scaffold.line;
    lineStart = next.length - scaffold.line.length;
  }
  const first = findBrackets(scaffold.line)[0];
  return { text: next, select: { start: lineStart + first.start, end: lineStart + first.end } };
}

/**
 * Lines that hold only a scaffold label and unfilled placeholders ("Tone: [direct / formal]").
 * Returns {keys: Set of signal keys, rest: the text without those lines}, so the analyzer can count
 * them as partly there instead of found.
 */
export function emptyScaffolds(input) {
  const text = String(input || "");
  const keys = new Set();
  const kept = [];
  for (const line of text.split("\n")) {
    const hasBracket = findBrackets(line).length > 0;
    const leftover = stripBrackets(line).trim().toLowerCase();
    let matched = null;
    if (hasBracket) {
      for (const [key, s] of Object.entries(SCAFFOLDS)) {
        const re = new RegExp(`^(?:${s.label.source})\\s*:?[\\s\\p{P}\\p{S}]*$`, "u");
        if (re.test(leftover)) {
          matched = key;
          break;
        }
      }
    }
    if (matched) keys.add(matched);
    else kept.push(line);
  }
  return { keys, rest: kept.join("\n") };
}
