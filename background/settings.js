// Settings and API key storage. Only the service worker reads keys; the panel sends a key once
// and afterwards only sees booleans. Keys live in storage.local ("Remember keys" on) or
// storage.session (off, forgotten when the browser closes). Reads merge both, session wins.

import { STORE, MAX_KEY_CHARS, normalizeSettings } from "../shared/constants.js";
import { PROVIDERS, getProvider } from "../shared/providers.js";
import { HttpError, redact } from "./llm/http.js";

export async function getSettings() {
  const data = await chrome.storage.local.get(STORE.SETTINGS);
  return normalizeSettings(data[STORE.SETTINGS]);
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const next = normalizeSettings({ ...current, ...patch });
  await chrome.storage.local.set({ [STORE.SETTINGS]: next });
  return next;
}

async function readArea(area) {
  const data = await chrome.storage[area].get(STORE.KEYS);
  const keys = data[STORE.KEYS];
  return keys && typeof keys === "object" ? keys : {};
}

async function getAllKeys() {
  const [local, session] = await Promise.all([readArea("local"), readArea("session")]);
  return { ...local, ...session };
}

export async function getKey(provider) {
  const keys = await getAllKeys();
  return keys[provider] || "";
}

export function validateKey(raw) {
  const key = String(raw ?? "").trim();
  if (!key) throw new HttpError(400, "Paste a key first.");
  if (key.length > MAX_KEY_CHARS) throw new HttpError(400, "That key is too long. Check you copied only the key.");
  if (/\s/.test(key)) throw new HttpError(400, "Keys can't contain spaces or line breaks. Check you copied only the key.");
  return key;
}

export async function setKey(provider, raw) {
  if (!getProvider(provider)) throw new HttpError(400, "Unknown provider.");
  const key = validateKey(raw);
  const { rememberKeys } = await getSettings();
  const keep = rememberKeys ? "local" : "session";
  const drop = rememberKeys ? "session" : "local";
  const [keepKeys, dropKeys] = await Promise.all([readArea(keep), readArea(drop)]);
  keepKeys[provider] = key;
  delete dropKeys[provider];
  await chrome.storage[keep].set({ [STORE.KEYS]: keepKeys });
  await chrome.storage[drop].set({ [STORE.KEYS]: dropKeys });
}

export async function clearKeys() {
  await Promise.all([chrome.storage.local.remove(STORE.KEYS), chrome.storage.session.remove(STORE.KEYS)]);
}

/** Switch "Remember keys" and move existing keys to the matching storage area. */
export async function setRemember(remember) {
  const keys = await getAllKeys();
  await saveSettings({ rememberKeys: !!remember });
  if (remember) {
    await chrome.storage.local.set({ [STORE.KEYS]: keys });
    await chrome.storage.session.remove(STORE.KEYS);
  } else {
    await chrome.storage.session.set({ [STORE.KEYS]: keys });
    await chrome.storage.local.remove(STORE.KEYS);
  }
}

/** {provider: true} when a key is saved or the provider needs none. */
export async function providerStatus() {
  const keys = await getAllKeys();
  const out = {};
  for (const [id, cfg] of Object.entries(PROVIDERS)) out[id] = cfg.needsKey === false || !!keys[id];
  return out;
}

/** Remove every stored key (and bearer tokens) from text bound for the UI. */
export async function redactSecrets(text) {
  const keys = await getAllKeys();
  return redact(text, Object.values(keys));
}
