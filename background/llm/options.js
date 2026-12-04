// Validate and resolve the engine options (provider, model, temperature, effort) from settings.
// Pure: no chrome.* calls.

import { getProvider } from "../../shared/providers.js";
import { CUSTOM_MODEL_RE, EFFORTS } from "../../shared/constants.js";
import { HttpError } from "./http.js";

/** The model to use: a custom id for this provider wins, then the picked model, then the first starter. */
export function resolveModel(settings) {
  const cfg = getProvider(settings.provider);
  const custom = String(settings.customModel?.[settings.provider] || "").trim();
  if (custom) return custom;
  if (settings.model) return settings.model;
  return cfg ? cfg.seed[0] : "";
}

export function validateOptions({ provider, model, temperature, reasoningEffort }) {
  const cfg = getProvider(provider);
  if (!cfg) throw new HttpError(400, "Pick a provider in the Engine card first.");
  if (!model || !CUSTOM_MODEL_RE.test(model)) {
    throw new HttpError(400, `"${String(model || "").slice(0, 40)}" is not a valid model id. Pick a model in the Engine card.`);
  }
  const t = Number(temperature);
  return {
    provider,
    model,
    cfg,
    temperature: Number.isFinite(t) ? Math.min(2, Math.max(0, t)) : 0.4,
    reasoningEffort: EFFORTS.includes(reasoningEffort) ? reasoningEffort : "medium",
  };
}

/** Engine options for a job, straight from saved settings. */
export function engineFromSettings(settings) {
  return validateOptions({
    provider: settings.provider,
    model: resolveModel(settings),
    temperature: settings.temperature,
    reasoningEffort: settings.reasoningEffort,
  });
}
