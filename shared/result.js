// Parse, repair and normalize Lyra's JSON reply, plus placeholder helpers.
// Model output is untrusted: everything is coerced to plain strings and clipped here,
// and the panel renders it with textContent only.

export const PLACEHOLDER_RE = /\[(?:INSERT |YOUR |SPECIFIC |ADD |PASTE )?[A-Z][A-Z0-9 _\-\/&.,']{3,60}\]/g;

const LIMITS = { prompt: 40000, long: 2000, short: 300, item: 600 };

// ---------- JSON parsing ----------

function tryParse(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function stripFence(text) {
  const m = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i.exec(text);
  return m ? m[1].trim() : text.trim();
}

/** Is the quote at index i the real end of a string? Look at what follows it. */
function closesString(text, i) {
  let j = i + 1;
  while (j < text.length && /\s/.test(text[j])) j++;
  if (j >= text.length) return true;
  const next = text[j];
  if (next === ":" || next === "}" || next === "]") return true;
  // A missing comma before the next key: the quote is followed by "key":
  if (next === '"' && j > i + 1 && /^"[^"\n]{1,80}"\s*:/.test(text.slice(j))) return true;
  if (next !== ",") return false;
  let k = j + 1;
  while (k < text.length && /\s/.test(text[k])) k++;
  if (k >= text.length) return true;
  const after = text.slice(k);
  return /^["{[\]}\d-]/.test(after) || /^(true|false|null)\b/.test(after);
}

/**
 * Best-effort repair of almost-JSON: escapes stray quotes and raw newlines inside strings,
 * drops trailing commas and inserts missing commas between values.
 */
export function repairJson(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") {
        out += ch + (text[i + 1] ?? "");
        i++;
      } else if (ch === '"') {
        if (closesString(text, i)) {
          inString = false;
          out += ch;
        } else {
          out += '\\"';
        }
      } else if (ch === "\n") out += "\\n";
      else if (ch === "\r") out += "\\r";
      else if (ch === "\t") out += "\\t";
      else if (ch < " ") out += " ";
      else out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === "}" || text[j] === "]") continue; // trailing comma
      out += ch;
      continue;
    }
    if (ch === '"' || ch === "{" || ch === "[") {
      const prev = out.trimEnd().slice(-1);
      if (prev && /["}\]\del]/.test(prev)) out += ",";
      if (ch === '"') inString = true;
    }
    out += ch;
  }
  if (inString) out += '"';
  return out;
}

// EVL-01: a Forge prompt can itself contain a fenced code example.
export function parseModelJson(text) {
  const raw = String(text ?? "");
  let value = tryParse(raw);
  if (value) return value;
  const unfenced = stripFence(raw);
  if (unfenced !== raw) {
    value = tryParse(unfenced);
    if (value) return value;
  }
  const first = unfenced.indexOf("{");
  const last = unfenced.lastIndexOf("}");
  if (first >= 0 && last > first) {
    const slice = unfenced.slice(first, last + 1);
    value = tryParse(slice) || tryParse(repairJson(slice));
    if (value) return value;
  }
  throw new Error("The model response was not valid JSON");
}

// ---------- normalizing ----------

function clip(value, max = LIMITS.long) {
  if (value === null || value === undefined) return "";
  const s = typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value);
  return s.trim().slice(0, max);
}

function stringList(value, maxItems = 20, maxLen = LIMITS.item) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.map((v) => clip(v, maxLen)).filter(Boolean).slice(0, maxItems);
}

const REQUEST_TYPE_NAMES = ["Creative", "Technical", "Educational", "Complex-agentic", "Content-generation"];

function normalizeRequestType(value) {
  const s = clip(value, LIMITS.short);
  const key = s.toLowerCase().replace(/[^a-z]/g, "");
  return REQUEST_TYPE_NAMES.find((t) => t.toLowerCase().replace(/[^a-z]/g, "") === key) || s;
}

const SLOT_LETTERS = { C: "Context", O: "Objective", S: "Style", T: "Tone", A: "Audience", R: "Response format" };
const SLOT_WORDS = [
  ["context", "Context"], ["objective", "Objective"], ["style", "Style"], ["tone", "Tone"],
  ["audience", "Audience"], ["response", "Response format"], ["format", "Response format"],
  ["constraint", "Constraints"], ["reasoning", "Reasoning"],
];

export function normalizeSlotName(value) {
  const s = clip(value, LIMITS.short).replace(/^[+\s]+/, "");
  const letter = /^([A-Za-z])(?:$|\s*[\u2014\u2013:\-\s])/.exec(s);
  if (letter && s.length === 1) return SLOT_LETTERS[letter[1].toUpperCase()] || s;
  const lower = s.toLowerCase();
  for (const [word, name] of SLOT_WORDS) if (lower.includes(word)) return name;
  if (letter && SLOT_LETTERS[letter[1].toUpperCase()]) return SLOT_LETTERS[letter[1].toUpperCase()];
  return s;
}

export function normalizeSlotStatus(value) {
  const s = clip(value, LIMITS.short).toLowerCase();
  if (s.startsWith("fill")) return "filled";
  if (s.startsWith("default")) return "defaulted";
  if (s.startsWith("place")) return "placeholder";
  if (s.includes("placeholder")) return "placeholder";
  if (s.includes("default")) return "defaulted";
  return "filled";
}

function normalizeSlots(value) {
  let list = value;
  if (list && !Array.isArray(list) && typeof list === "object") {
    list = Object.entries(list).map(([slot, v]) =>
      v && typeof v === "object" ? { slot, ...v } : { slot, value: v });
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      if (typeof item === "string") return { slot: normalizeSlotName(item), status: "filled", value: "" };
      if (!item || typeof item !== "object") return null;
      return {
        slot: normalizeSlotName(item.slot || item.name || ""),
        status: normalizeSlotStatus(item.status),
        value: clip(item.value, LIMITS.item),
      };
    })
    .filter((s) => s && s.slot)
    .slice(0, 12);
}

function normalizeScorecard(value) {
  const list = Array.isArray(value) ? value : [];
  return list
    .map((item) => {
      if (typeof item === "string") return { criterion: clip(item, LIMITS.item), result: "PASS" };
      if (!item || typeof item !== "object") return null;
      const r = clip(item.result, 40).toUpperCase();
      return { criterion: clip(item.criterion, LIMITS.item), result: r.includes("FAIL") ? "FAIL" : "PASS" };
    })
    .filter((s) => s && s.criterion)
    .slice(0, 6);
}

function normalizeQuestions(value) {
  const list = Array.isArray(value) ? value : [];
  return list
    .map((item) => (typeof item === "string" ? { question: item } : item))
    .filter((q) => q && typeof q === "object" && clip(q.question))
    .slice(0, 3)
    .map((q, i) => ({
      id: clip(q.id, 40) || `q${i + 1}`,
      slot: q.slot ? normalizeSlotName(q.slot) : "",
      question: clip(q.question, LIMITS.item),
      why: clip(q.why, LIMITS.item),
      suggestions: stringList(q.suggestions, 4, 200),
    }));
}

/** Every placeholder in a text, in order of first appearance, without duplicates. */
export function findPlaceholders(text) {
  const found = String(text || "").match(new RegExp(PLACEHOLDER_RE.source, "g")) || [];
  return [...new Set(found)];
}

export function normalizeResult(obj) {
  if (!obj || typeof obj !== "object") throw new Error("The model response was not valid JSON");
  const questions = normalizeQuestions(obj.questions);
  const optimizedPrompt = clip(obj.optimizedPrompt, LIMITS.prompt);
  let status = clip(obj.status, 40).toLowerCase() === "needs_input" && questions.length ? "needs_input" : "optimized";
  if (status === "optimized" && !optimizedPrompt) {
    if (questions.length) status = "needs_input";
    else throw new Error("The model returned no optimized prompt");
  }
  const listed = stringList(obj.placeholders, 40, 120).filter((p) => optimizedPrompt.includes(p));
  const placeholders = [...new Set([...listed, ...findPlaceholders(optimizedPrompt)])];
  const diagnosis = obj.diagnosis && typeof obj.diagnosis === "object" ? obj.diagnosis : {};
  return {
    status,
    mode: clip(obj.mode, 40).toUpperCase().includes("DETAIL") ? "DETAIL" : "BASIC",
    modeNote: clip(obj.modeNote, LIMITS.item),
    targetAI: clip(obj.targetAI, LIMITS.short),
    requestType: normalizeRequestType(obj.requestType),
    assumptions: stringList(obj.assumptions, 12),
    diagnosis: { intent: clip(diagnosis.intent, LIMITS.item), gaps: stringList(diagnosis.gaps, 12) },
    questions: status === "needs_input" ? questions : [],
    optimizedPrompt: status === "needs_input" ? "" : optimizedPrompt,
    whatChanged: stringList(obj.whatChanged, 12),
    changedSections: stringList(obj.changedSections, 12),
    slots: normalizeSlots(obj.slots),
    scorecard: normalizeScorecard(obj.scorecard),
    revisionNote: clip(obj.revisionNote, LIMITS.item),
    residualRisk: clip(obj.residualRisk, LIMITS.item),
    placeholders: status === "needs_input" ? [] : placeholders,
    proTip: clip(obj.proTip, LIMITS.long),
  };
}

// ---------- placeholder filling (used by the panel and the worker) ----------

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A global regex that matches Lyra's exact listed placeholders (longest first) or the generic pattern. */
export function placeholderRegex(listed) {
  const exact = [...new Set((listed || []).filter(Boolean))].sort((a, b) => b.length - a.length).map(escapeRe);
  const parts = [...exact, PLACEHOLDER_RE.source];
  return new RegExp(parts.join("|"), "g");
}

/** Replace filled placeholders with the user's values. Empty values leave the placeholder in place. */
export function applyFilled(text, filled) {
  let out = String(text || "");
  const keys = Object.keys(filled || {}).filter((k) => String(filled[k] || "").trim());
  keys.sort((a, b) => b.length - a.length);
  for (const key of keys) out = out.split(key).join(String(filled[key]).trim());
  return out;
}

/**
 * Keep the history at `limit` entries, dropping the oldest unstarred ones first.
 * Starred entries are never trimmed, even when they alone exceed the limit.
 */
export function trimHistory(history, limit) {
  const starred = history.filter((e) => e.starred).length;
  let room = Math.max(0, limit - starred);
  return history.filter((e) => {
    if (e.starred) return true;
    if (room > 0) {
      room--;
      return true;
    }
    return false;
  });
}

/** The optimized prompt with the user's placeholder values applied. */
export function filledPrompt(entry) {
  return applyFilled(entry?.result?.optimizedPrompt || "", entry?.filled || {});
}

/** Placeholders still present after filling. */
export function unfilledPlaceholders(entry) {
  const list = entry?.result?.placeholders || [];
  const filled = entry?.filled || {};
  return list.filter((p) => !String(filled[p] || "").trim());
}
