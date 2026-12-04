// Model catalog: starter models from the registry plus the live list from the provider,
// cached in psModelCache. OpenRouter's live list also carries per-model prices.

import { STORE, SHORT_TIMEOUT_MS } from "../shared/constants.js";
import { getProvider } from "../shared/providers.js";
import { getJson, HttpError } from "./llm/http.js";
import * as openai from "./llm/providers/openai.js";
import * as anthropic from "./llm/providers/anthropic.js";
import * as gemini from "./llm/providers/gemini.js";
import * as compat from "./llm/providers/compat.js";
import { getKey } from "./settings.js";

function authHeadersFor(cfg, apiKey) {
  if (cfg.kind === "openai") return openai.authHeaders(apiKey);
  if (cfg.kind === "anthropic") return anthropic.authHeaders(apiKey);
  if (cfg.kind === "gemini") return gemini.authHeaders(apiKey);
  return compat.authHeaders(cfg, apiKey);
}

/** Turn a provider's model-list reply into {ids, pricing}. Exported for tests. */
export function parseModelList(provider, data) {
  const cfg = getProvider(provider);
  let ids = [];
  const pricing = {};
  if (cfg.kind === "gemini") {
    ids = (data?.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => String(m.name || "").replace(/^models\//, ""));
  } else if (provider === "openrouter") {
    for (const m of data?.data || []) {
      const out = m.architecture?.output_modalities;
      const textOnly = Array.isArray(out) ? out.includes("text") && !out.includes("image") : !/->.*image/.test(m.architecture?.modality || "");
      if (!m.id || !textOnly) continue;
      ids.push(m.id);
      const p = Number(m.pricing?.prompt);
      const c = Number(m.pricing?.completion);
      if (Number.isFinite(p) && Number.isFinite(c) && p >= 0 && c >= 0) pricing[m.id] = { input: p * 1e6, output: c * 1e6 };
    }
  } else {
    ids = (data?.data || data?.models || []).map((m) => (typeof m === "string" ? m : m.id || m.name)).filter(Boolean);
  }
  if (typeof cfg.liveFilter === "function") ids = ids.filter((id) => cfg.liveFilter(id));
  ids = [...new Set(ids.filter((id) => typeof id === "string" && id.length <= 120))].sort((a, b) => a.localeCompare(b));
  return { ids, pricing };
}

async function readCache() {
  const data = await chrome.storage.local.get(STORE.MODEL_CACHE);
  return data[STORE.MODEL_CACHE] || {};
}

/** Fetch the live list from the provider and cache it. Throws a friendly HttpError on failure. */
export async function refreshModels(provider) {
  const cfg = getProvider(provider);
  if (!cfg) throw new HttpError(400, "Unknown provider.");
  const apiKey = await getKey(provider);
  if (cfg.needsKey !== false && !apiKey) throw new HttpError(401, `Add your ${cfg.label} key in Settings first.`);
  let data;
  try {
    data = await getJson(cfg.modelsUrl, { headers: authHeadersFor(cfg, apiKey), timeoutMs: SHORT_TIMEOUT_MS, label: cfg.label, secrets: [apiKey] });
  } catch (err) {
    throw provider === "ollama" ? compat.explain(err, { provider, model: "" }) : err;
  }
  const { ids, pricing } = parseModelList(provider, data);
  const cache = await readCache();
  cache[provider] = { ids, pricing, fetchedAt: Date.now() };
  await chrome.storage.local.set({ [STORE.MODEL_CACHE]: cache });
  return cache[provider];
}

/** {seed, ids, pricing, fetchedAt, live} for the Engine card. */
export async function listModels(provider, refresh) {
  const cfg = getProvider(provider);
  if (!cfg) throw new HttpError(400, "Unknown provider.");
  let entry = (await readCache())[provider];
  if (refresh) entry = await refreshModels(provider);
  return {
    seed: [...cfg.seed],
    ids: entry?.ids || [],
    pricing: entry?.pricing || {},
    fetchedAt: entry?.fetchedAt || 0,
    live: !!entry,
  };
}

export async function livePricesFor(provider) {
  return (await readCache())[provider]?.pricing || {};
}
