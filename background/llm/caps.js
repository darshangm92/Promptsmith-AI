// Learned per-model capabilities (psModelCaps in storage.local). When a provider rejects a
// parameter for a model, we remember it here so the next call skips it without a failed round trip.

import { STORE } from "../../shared/constants.js";

const capKey = (provider, model) => `${provider}/${model}`;

export async function getCaps(provider, model) {
  const data = await chrome.storage.local.get(STORE.MODEL_CAPS);
  const all = data[STORE.MODEL_CAPS] || {};
  return { ...(all[capKey(provider, model)] || {}) };
}

export async function markCap(provider, model, patch) {
  const data = await chrome.storage.local.get(STORE.MODEL_CAPS);
  const all = data[STORE.MODEL_CAPS] || {};
  const key = capKey(provider, model);
  all[key] = { ...(all[key] || {}), ...patch, learnedAt: Date.now() };
  await chrome.storage.local.set({ [STORE.MODEL_CAPS]: all });
  return all[key];
}
