// Adapter for any OpenAI-compatible /chat/completions API (Groq, DeepSeek, Mistral, xAI,
// OpenRouter, Inception Labs, Ollama). Per-provider quirks come from the registry entry (cfg).

import { maxOutputFor } from "../../../shared/providers.js";
import { HttpError } from "../http.js";

export function authHeaders(cfg, apiKey) {
  const headers = { "Content-Type": "application/json", ...(cfg.extraHeaders || {}) };
  if (cfg.needsKey !== false && apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return headers;
}

export function buildRequest(opts, ctx) {
  const { model, temperature, reasoningEffort, system, user, json } = opts;
  const { cfg, apiKey, limits, caps = {} } = ctx;
  const reasoning = typeof cfg.reasoning === "function" && cfg.reasoning(model);
  const messages = [];
  if (system) messages.push({ role: "system", content: system });
  messages.push({ role: "user", content: user });
  const body = { model, messages };

  if (!caps.noTemperature && Number.isFinite(temperature)) {
    body.temperature = Math.min(cfg.maxTemperature ?? 2, Math.max(0, temperature));
  }
  let maxTokens = reasoning ? limits.reasoningMaxTokens : limits.maxTokens;
  const modelCap = maxOutputFor(cfg, model);
  if (modelCap) maxTokens = Math.min(maxTokens, modelCap);
  if (caps.maxTokensCap) maxTokens = Math.min(maxTokens, caps.maxTokensCap);
  body[cfg.tokenField || "max_tokens"] = maxTokens;

  if (reasoning && reasoningEffort && !caps.noReasoningEffort) body.reasoning_effort = reasoningEffort;
  if (json && cfg.json && !caps.noJson) body.response_format = { type: "json_object" };
  return { url: cfg.endpoint, headers: authHeaders(cfg, apiKey), body };
}

/** Remove <think> blocks some open models put before the answer. */
export function stripThink(text) {
  return String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^\s*<think>[\s\S]*$/i, "")
    .trim();
}

export function parse(data) {
  const choice = data?.choices?.[0] || {};
  const usage = data?.usage || {};
  const content = choice.message?.content;
  const raw = typeof content === "string" ? content : Array.isArray(content) ? content.map((p) => p?.text || "").join("") : "";
  return {
    text: stripThink(raw),
    truncated: choice.finish_reason === "length",
    inputTokens: usage.prompt_tokens || 0,
    outputTokens: usage.completion_tokens || 0,
    reasoningTokens: usage.completion_tokens_details?.reasoning_tokens || 0,
  };
}

export function explain(err, { provider, model } = {}) {
  if (provider !== "ollama") return err;
  if (err.status === 401 || err.status === 403) {
    return new HttpError(err.status, "Ollama refused the extension's request. Quit Ollama, set OLLAMA_ORIGINS=chrome-extension://* and start it again.");
  }
  if (err.status === 404) {
    return new HttpError(404, `Ollama does not have "${model}". Run: ollama pull ${model}`);
  }
  if (err.status === 0) {
    return new HttpError(0, "Can't reach Ollama at http://localhost:11434. Start it with: ollama serve");
  }
  return err;
}
