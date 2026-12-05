// Provider registry: one entry per LLM provider the extension can call.
// Pure data plus small helpers (no chrome.* calls) so tests and both sides of the extension share it.
// Seed model ids are starter suggestions current as of December 2026; the live list is the source of truth.

const hides = (words) => (id) => !new RegExp(words.join("|"), "i").test(id);

const isGptOss = (model) => /^openai\/gpt-oss/i.test(model || "");

export const PROVIDERS = Object.freeze({
  groq: {
    label: "Groq",
    kind: "compat",
    tagline: "Fast and has a free tier. The quickest way to start.",
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    modelsUrl: "https://api.groq.com/openai/v1/models",
    keyUrl: "https://console.groq.com/keys",
    seed: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"],
    featured: true,
    json: true,
    tokenField: "max_completion_tokens",
    reasoning: isGptOss,
    maxOutput: { "openai/gpt-oss": 65536, "qwen/": 16384 },
    liveFilter: hides(["whisper", "tts", "playai", "orpheus", "guard", "safeguard", "distil", "compound", "allam"]),
  },
  openai: {
    label: "OpenAI",
    kind: "openai",
    tagline: "GPT models through Chat Completions.",
    endpoint: "https://api.openai.com/v1/chat/completions",
    modelsUrl: "https://api.openai.com/v1/models",
    keyUrl: "https://platform.openai.com/api-keys",
    seed: ["gpt-6.1-sol", "gpt-6-luna", "gpt-6-astra", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5", "gpt-5.4-mini", "gpt-5.4-nano"],
    json: true,
    liveFilter: (id) =>
      /^(gpt-|o\d)/i.test(id) &&
      !/audio|realtime|tts|transcribe|image|search|embedding|instruct|codex|chat-latest/i.test(id),
  },
  anthropic: {
    label: "Anthropic",
    kind: "anthropic",
    tagline: "Claude models with adaptive thinking.",
    endpoint: "https://api.anthropic.com/v1/messages",
    modelsUrl: "https://api.anthropic.com/v1/models?limit=100",
    keyUrl: "https://platform.claude.com/settings/keys",
    seed: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"],
    json: false,
    liveFilter: (id) => /^claude-/i.test(id),
  },
  gemini: {
    label: "Google Gemini",
    kind: "gemini",
    tagline: "Gemini models from Google AI Studio.",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
    modelsUrl: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
    keyUrl: "https://aistudio.google.com/apikey",
    seed: ["gemini-4-argon"],
    json: true,
    liveFilter: (id) => /^gemini/i.test(id) && !/embedding|aqa|image|tts|live/i.test(id),
  },
  deepseek: {
    label: "DeepSeek",
    kind: "compat",
    tagline: "Low-cost chat and reasoning models.",
    endpoint: "https://api.deepseek.com/chat/completions",
    modelsUrl: "https://api.deepseek.com/models",
    keyUrl: "https://platform.deepseek.com/api_keys",
    seed: ["deepseek-chat", "deepseek-reasoner"],
    json: true,
  },
  mistral: {
    label: "Mistral AI",
    kind: "compat",
    tagline: "European models, including Codestral for code.",
    endpoint: "https://api.mistral.ai/v1/chat/completions",
    modelsUrl: "https://api.mistral.ai/v1/models",
    keyUrl: "https://console.mistral.ai/api-keys",
    seed: ["mistral-large-latest", "mistral-medium-latest", "mistral-small-latest", "codestral-latest"],
    json: true,
    maxTemperature: 1.5,
    liveFilter: hides(["embed", "moderation", "ocr", "transcribe", "voxtral"]),
  },
  xai: {
    label: "xAI Grok",
    kind: "compat",
    tagline: "Grok models from xAI.",
    endpoint: "https://api.x.ai/v1/chat/completions",
    modelsUrl: "https://api.x.ai/v1/models",
    keyUrl: "https://console.x.ai",
    seed: ["grok-4", "grok-3-mini"],
    json: true,
    liveFilter: hides(["image", "vision", "imagine"]),
  },
  openrouter: {
    label: "OpenRouter",
    kind: "compat",
    tagline: "One key for hundreds of models, with live prices.",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    modelsUrl: "https://openrouter.ai/api/v1/models",
    keyUrl: "https://openrouter.ai/keys",
    seed: ["openrouter/auto"],
    json: false,
    extraHeaders: { "X-Title": "PromptSmith AI" },
    livePrices: true,
  },
  inception: {
    label: "Inception Labs",
    kind: "compat",
    tagline: "Mercury diffusion models, very fast.",
    endpoint: "https://api.inceptionlabs.ai/v1/chat/completions",
    modelsUrl: "https://api.inceptionlabs.ai/v1/models",
    keyUrl: "https://platform.inceptionlabs.ai",
    seed: ["mercury-2"],
    json: false,
  },
  ollama: {
    label: "Ollama (local)",
    kind: "compat",
    tagline: "Runs on your own machine. No key, no cost.",
    endpoint: "http://localhost:11434/v1/chat/completions",
    modelsUrl: "http://localhost:11434/v1/models",
    keyUrl: "https://ollama.com/download",
    seed: ["llama3.2", "qwen2.5-coder"],
    json: true,
    needsKey: false,
    local: true,
  },
});

export const PROVIDER_IDS = Object.freeze(Object.keys(PROVIDERS));

/** FRG-03: short provider names for the header pill. */
const SHORT_NAMES = Object.freeze({
  groq: "Groq", openai: "OpenAI", anthropic: "Anthropic", gemini: "Gemini", deepseek: "DeepSeek",
  mistral: "Mistral", xai: "xAI", openrouter: "OpenRouter", inception: "Inception", ollama: "Ollama",
});

export function shortLabel(id) {
  return SHORT_NAMES[id] || getProvider(id)?.label || String(id || "");
}

/**
 * FRG-03: shorten a model id from the middle ("gemini-2.5-…-preview"), keeping both ends readable.
 * Returns the id unchanged when it already fits in `max` characters.
 */
export function middleTruncate(value, max = 22) {
  const text = String(value || "");
  if (text.length <= max) return text;
  const room = Math.max(2, max - 1);
  const head = Math.ceil(room / 2);
  const tail = Math.floor(room / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

/** FRG-03: models that are routers rather than listed ids, so they are never stale. */
const NEVER_STALE = new Set(["openrouter/auto"]);

/**
 * FRG-03: is the selected model missing from the provider's live list?
 * Returns null when it is fine or when there is no live list to compare with, otherwise
 * {kind, message}: kind "custom" (a custom id, soft note), "local" (Ollama) or "missing" (picker model).
 */
export function staleModel({ provider, model, custom = false, live = false, liveIds = [] }) {
  if (!live || !Array.isArray(liveIds) || !liveIds.length || !model) return null;
  if (NEVER_STALE.has(model) || liveIds.includes(model)) return null;
  if (provider === "ollama") return { kind: "local", message: `Model not found locally. Run: ollama pull ${model}` };
  if (custom) return { kind: "custom", message: "This model wasn't found in the latest provider list. It may still be valid." };
  return { kind: "missing", message: "This model is no longer on your key. Pick a current one." };
}

/** FRG-03: the model to recommend instead: the first starter model on the live list, else the first live id. */
export function recommendedModel(seed = [], liveIds = []) {
  return seed.find((id) => liveIds.includes(id)) || liveIds[0] || null;
}

export function getProvider(id) {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, id) ? PROVIDERS[id] : null;
}

export function needsKey(id) {
  const p = getProvider(id);
  return !!p && p.needsKey !== false;
}

/** Output-token ceiling for a model: exact id first, then the longest matching prefix. */
export function maxOutputFor(cfg, model) {
  const table = cfg && cfg.maxOutput;
  if (!table || !model) return null;
  if (table[model]) return table[model];
  let best = null;
  let bestLen = -1;
  for (const [key, n] of Object.entries(table)) {
    if (model.startsWith(key) && key.length > bestLen) {
      best = n;
      bestLen = key.length;
    }
  }
  return best;
}

/** OpenAI reasoning models: gpt-5*, gpt-6* and o<digit>*. */
export function isOpenAIReasoning(model) {
  return /^(gpt-5|gpt-6|o\d)/i.test(model || "");
}

/** Current Claude models think adaptively and reject sampling parameters. */
export function isCurrentClaude(model) {
  return /^claude-(fable|mythos|opus-5|sonnet-5|haiku-5)/i.test(model || "");
}

/** Claude models that take the server-side fallback beta. */
export function claudeTakesFallback(model) {
  return /^claude-(fable-5-[12]|mythos-5-[12]|opus-5|sonnet-5-5)/i.test(model || "");
}

/**
 * Which sampling controls make sense for a provider and model.
 * Returns {temperature, effort, note} so the Engine card can show or hide the controls.
 */
export function samplingFor(providerId, model) {
  const cfg = getProvider(providerId);
  if (!cfg) return { temperature: true, effort: false, note: "" };
  if (cfg.kind === "openai" && isOpenAIReasoning(model)) {
    return { temperature: false, effort: true, note: "Reasoning models ignore temperature; effort sets how hard they think." };
  }
  if (cfg.kind === "anthropic" && isCurrentClaude(model)) {
    return { temperature: false, effort: true, note: "Current Claude models think adaptively; effort sets how hard." };
  }
  if (cfg.kind === "compat" && typeof cfg.reasoning === "function" && cfg.reasoning(model)) {
    return { temperature: true, effort: true, note: "" };
  }
  return { temperature: true, effort: false, note: "" };
}
