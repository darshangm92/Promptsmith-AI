// Google Gemini generateContent adapter. The key goes in the x-goog-api-key header, never in the URL.

import { HttpError } from "../http.js";

export function authHeaders(apiKey) {
  return { "Content-Type": "application/json", "x-goog-api-key": apiKey };
}

export function buildRequest(opts, ctx) {
  const { model, temperature, system, user, json } = opts;
  const { cfg, apiKey, limits, caps = {} } = ctx;
  let maxOutputTokens = limits.reasoningMaxTokens;
  if (caps.maxTokensCap) maxOutputTokens = Math.min(maxOutputTokens, caps.maxTokensCap);
  const generationConfig = { maxOutputTokens };
  if (!caps.noTemperature && Number.isFinite(temperature)) generationConfig.temperature = Math.min(2, Math.max(0, temperature));
  if (json && !caps.noJson) generationConfig.responseMimeType = "application/json";
  const body = { contents: [{ role: "user", parts: [{ text: user }] }], generationConfig };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const url = cfg.endpoint.replace("{model}", encodeURIComponent(model));
  return { url, headers: authHeaders(apiKey), body };
}

export function parse(data) {
  const candidate = data?.candidates?.[0];
  if (!candidate) {
    const reason = data?.promptFeedback?.blockReason || "no reason given";
    throw new HttpError(422, `Gemini returned no answer (blocked: ${reason}). Try rephrasing the rough prompt.`);
  }
  const parts = Array.isArray(candidate.content?.parts) ? candidate.content.parts : [];
  const usage = data?.usageMetadata || {};
  return {
    text: parts.filter((p) => !p?.thought).map((p) => p?.text || "").join(""),
    truncated: candidate.finishReason === "MAX_TOKENS",
    inputTokens: usage.promptTokenCount || 0,
    outputTokens: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0),
    reasoningTokens: usage.thoughtsTokenCount || 0,
  };
}

export function explain(err) {
  return err;
}
