// Shared constants: message names, storage keys, Forge options and defaults.
// Pure module (no chrome.* calls) so both the panel, the worker and Node tests can import it.

import { TEMPLATE_ROLES, DEFAULT_TEMPLATE_ROLE } from "./templates.js";

export const MSG = Object.freeze({
  STATUS: "ps:status",
  MODELS: "ps:models",
  TEST_KEY: "ps:testKey",
  SET_KEY: "ps:setKey",
  CLEAR_KEYS: "ps:clearKeys",
  SET_REMEMBER: "ps:setRemember",
});

export const JOB_PORT = "ps:job";

export const JOB_KIND = Object.freeze({
  OPTIMIZE: "optimize",
  TEST_DRIVE: "testdrive",
});

export const STORE = Object.freeze({
  SETTINGS: "psSettings",
  KEYS: "psKeys",
  MODEL_CACHE: "psModelCache",
  MODEL_CAPS: "psModelCaps",
  HISTORY: "psHistory",
  CURRENT: "psCurrent",
  DRAFT: "psDraft",
  PENDING: "psPending",
  JOB: "psJob",
});

export const TARGETS = Object.freeze([
  { id: "ChatGPT", label: "ChatGPT" },
  { id: "Claude", label: "Claude" },
  { id: "Gemini", label: "Gemini" },
  { id: "Coding agent (GitHub Copilot, Cursor, Claude Code)", label: "Coding agent" },
  { id: "Other (any LLM)", label: "Any LLM" },
]);

export const MODES = Object.freeze([
  { id: "AUTO", label: "Auto", hint: "Lyra picks BASIC or DETAIL from the request." },
  { id: "BASIC", label: "Basic", hint: "Smart defaults, no questions, instant prompt." },
  { id: "DETAIL", label: "Detail", hint: "Up to 3 clarifying questions, full scorecard." },
]);

export const REQUEST_TYPES = Object.freeze([
  "Auto-detect",
  "Technical",
  "Complex-agentic",
  "Educational",
  "Creative",
  "Content-generation",
]);

export const REFINEMENTS = Object.freeze([
  "Make it shorter",
  "Make it more detailed",
  "Add few-shot examples",
  "Add edge cases and negative constraints",
  "Stricter output format",
  "More formal tone",
  "More casual tone",
  "Ask for step-by-step reasoning",
]);

export const EFFORTS = Object.freeze(["low", "medium", "high"]);

export const MAX_PROMPT_CHARS = 20000;
export const MAX_EXTRA_CHARS = 1500;
export const MAX_REFINEMENT_CHARS = 1000;
export const MAX_ANSWERS = 3;
export const MAX_KEY_CHARS = 512;
export const JOB_PING_MS = 20000;
export const SHORT_TIMEOUT_MS = 15000;
export const PENDING_MAX_AGE_MS = 5 * 60 * 1000;
export const CUSTOM_MODEL_RE = /^[A-Za-z0-9._:\-/@]{1,120}$/;

export const ADVANCED_LIMITS = Object.freeze({
  timeoutMs: { min: 10000, max: 280000 },
  maxTokens: { min: 512, max: 64000 },
  reasoningMaxTokens: { min: 1024, max: 128000 },
});

export const HISTORY_LIMITS = Object.freeze({ min: 5, max: 500 });

export const DEFAULT_SETTINGS = Object.freeze({
  provider: "groq",
  model: "",
  customModel: {},
  temperature: 0.4,
  reasoningEffort: "medium",
  rememberKeys: true,
  advanced: { timeoutMs: 180000, maxTokens: 8000, reasoningMaxTokens: 24000 },
  theme: "system",
  targetAI: "ChatGPT",
  mode: "AUTO",
  requestType: "Auto-detect",
  templateRole: DEFAULT_TEMPLATE_ROLE,
  keepHistory: true,
  historyLimit: 50,
  showDetails: true,
  quickStart: "auto",
  forgeCount: 0,
});

/** FRG-02: Quick start collapses on its own after this many successful forges, unless the user chose. */
export const QUICK_START_AUTO_COLLAPSE = 5;
const QUICK_START_STATES = ["auto", "open", "closed"];

function clampNum(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Merge stored settings over the defaults and clamp every ranged value. */
export function normalizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const d = DEFAULT_SETTINGS;
  const adv = src.advanced && typeof src.advanced === "object" ? src.advanced : {};
  const L = ADVANCED_LIMITS;
  const temp = Number(src.temperature);
  return {
    ...d,
    ...src,
    customModel: src.customModel && typeof src.customModel === "object" ? { ...src.customModel } : {},
    temperature: Number.isFinite(temp) ? Math.min(2, Math.max(0, temp)) : d.temperature,
    reasoningEffort: EFFORTS.includes(src.reasoningEffort) ? src.reasoningEffort : d.reasoningEffort,
    rememberKeys: src.rememberKeys !== false,
    advanced: {
      timeoutMs: clampNum(adv.timeoutMs, L.timeoutMs.min, L.timeoutMs.max, d.advanced.timeoutMs),
      maxTokens: clampNum(adv.maxTokens, L.maxTokens.min, L.maxTokens.max, d.advanced.maxTokens),
      reasoningMaxTokens: clampNum(adv.reasoningMaxTokens, L.reasoningMaxTokens.min, L.reasoningMaxTokens.max, d.advanced.reasoningMaxTokens),
    },
    theme: ["system", "light", "dark"].includes(src.theme) ? src.theme : d.theme,
    targetAI: TARGETS.some((t) => t.id === src.targetAI) ? src.targetAI : d.targetAI,
    mode: MODES.some((m) => m.id === src.mode) ? src.mode : d.mode,
    requestType: REQUEST_TYPES.includes(src.requestType) ? src.requestType : d.requestType,
    templateRole: TEMPLATE_ROLES.some((r) => r.id === src.templateRole) ? src.templateRole : d.templateRole,
    keepHistory: src.keepHistory !== false,
    historyLimit: clampNum(src.historyLimit, HISTORY_LIMITS.min, HISTORY_LIMITS.max, d.historyLimit),
    showDetails: src.showDetails !== false,
    quickStart: QUICK_START_STATES.includes(src.quickStart) ? src.quickStart : d.quickStart,
    forgeCount: clampNum(src.forgeCount, 0, 1e9, d.forgeCount),
  };
}

/**
 * FRG-02: is the Quick start card collapsed? An explicit user choice wins; on "auto" it collapses after
 * QUICK_START_AUTO_COLLAPSE successful forges.
 */
export function quickStartCollapsed(s) {
  if (s.quickStart === "open") return false;
  if (s.quickStart === "closed") return true;
  return (s.forgeCount || 0) >= QUICK_START_AUTO_COLLAPSE;
}

/** FRG-02: one-line summary of the forge settings shown above the Forge button. */
export function forgeSummary(s) {
  const mode = MODES.find((m) => m.id === s.mode)?.label || s.mode;
  const type = s.requestType === "Auto-detect" ? "auto-detect" : s.requestType;
  return `For ${targetLabel(s.targetAI)} · ${mode} mode · Type: ${type}`;
}

export function targetLabel(id) {
  const t = TARGETS.find((x) => x.id === id);
  return t ? t.label : id || "";
}
