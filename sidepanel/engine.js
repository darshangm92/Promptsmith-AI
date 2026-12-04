// Engine card (provider, model, custom id, temperature, effort) and the header engine pill.
// Shows or hides temperature and effort per model, and lists starter plus live models.

import { MSG, CUSTOM_MODEL_RE } from "../shared/constants.js";
import { PROVIDERS, PROVIDER_IDS, getProvider, samplingFor } from "../shared/providers.js";
import { priceFor, priceLabel } from "../shared/pricing.js";
import { el, $, clear, on, emit, send, busy, toastError, toast, getSettings, saveSettings, switchTab } from "./ui.js";

let status = {};
let catalog = { seed: [], ids: [], pricing: {}, live: false };
let catalogFor = "";

export function providerReady(id = getSettings().provider) {
  return !!status[id];
}

export function currentModel(s = getSettings()) {
  const custom = String(s.customModel?.[s.provider] || "").trim();
  if (custom) return custom;
  if (s.model) return s.model;
  return getProvider(s.provider)?.seed[0] || "";
}

export function engineLabel() {
  const s = getSettings();
  return `${getProvider(s.provider)?.label || s.provider} · ${currentModel(s)}`;
}

export async function refreshStatus() {
  try {
    const reply = await send(MSG.STATUS);
    status = reply.providers || {};
  } catch (err) {
    console.warn("PromptSmith: status check failed", err);
  }
  renderProviders();
  renderPill();
  emit("status", status);
  return status;
}

export function getStatus() {
  return status;
}

function renderPill() {
  const s = getSettings();
  const cfg = getProvider(s.provider);
  const ready = providerReady();
  const pill = $("#enginePill");
  pill.classList.toggle("ready", ready);
  $("#enginePillText").textContent = ready ? engineLabel() : `Add ${cfg.label} key`;
  pill.title = ready ? `Engine: ${engineLabel()}. Click to change.` : `Add your ${cfg.label} API key in Settings`;
  $("#engineSummary").textContent = engineLabel();
}

function renderProviders() {
  const select = $("#provider");
  const value = getSettings().provider;
  clear(select);
  for (const id of PROVIDER_IDS) {
    const cfg = PROVIDERS[id];
    const suffix = cfg.needsKey === false ? "" : status[id] ? "" : " (no key yet)";
    select.append(el("option", { value: id, text: cfg.label + suffix, selected: id === value }));
  }
  select.value = value;
}

function renderModels() {
  const s = getSettings();
  const cfg = getProvider(s.provider);
  const select = $("#model");
  clear(select);
  const seed = catalog.seed.length ? catalog.seed : cfg.seed;
  const picked = s.model || seed[0];
  const recommended = el("optgroup", { label: "Recommended" });
  const seen = new Set();
  for (const id of seed) {
    recommended.append(el("option", { value: id, text: id }));
    seen.add(id);
  }
  if (picked && !seen.has(picked) && !catalog.ids.includes(picked)) {
    recommended.append(el("option", { value: picked, text: picked }));
    seen.add(picked);
  }
  select.append(recommended);
  if (catalog.ids.length) {
    const where = s.provider === "ollama" ? "on your machine" : "on your key";
    const all = el("optgroup", { label: `All models ${where} (${catalog.ids.length})` });
    for (const id of catalog.ids) all.append(el("option", { value: id, text: id }));
    select.append(all);
  }
  select.value = picked;
  const hasCustom = !!String(s.customModel?.[s.provider] || "").trim();
  select.disabled = hasCustom;
  select.title = hasCustom ? "A custom model id is set for this provider, so it overrides this list." : "";
  renderInfo();
}

function renderInfo() {
  const s = getSettings();
  const model = currentModel(s);
  const price = priceFor(s.provider, model, catalog.pricing);
  const source = catalog.live ? "live list" : "starter list";
  $("#modelInfo").textContent = `${priceLabel(price)} · ${source}`;
}

function renderSampling() {
  const s = getSettings();
  const sampling = samplingFor(s.provider, currentModel(s));
  $("#tempRow").hidden = !sampling.temperature;
  $("#effortRow").hidden = !sampling.effort;
  $("#effortNote").textContent = sampling.note;
  const max = 1.5;
  $("#temperature").value = String(Math.min(max, s.temperature));
  $("#tempValue").textContent = Number(Math.min(max, s.temperature)).toFixed(1);
  $("#effort").value = s.reasoningEffort;
}

function renderCustom() {
  const s = getSettings();
  const input = $("#customModel");
  if (document.activeElement !== input) input.value = s.customModel?.[s.provider] || "";
  input.classList.remove("invalid");
  $("#customModelHint").classList.remove("error");
  $("#customModelHint").textContent = input.value ? "Using this id instead of the list above." : "";
}

function renderAll() {
  renderProviders();
  renderModels();
  renderCustom();
  renderSampling();
  renderPill();
}

/** Load the model list for the current provider (cached unless refresh). */
export async function loadModels(refresh = false) {
  const provider = getSettings().provider;
  try {
    const reply = await send(MSG.MODELS, { provider, refresh });
    if (getSettings().provider !== provider) return;
    catalog = { seed: reply.seed, ids: reply.ids, pricing: reply.pricing || {}, live: !!reply.live };
    catalogFor = provider;
  } catch (err) {
    if (refresh) throw err;
    catalog = { seed: getProvider(provider).seed, ids: [], pricing: {}, live: false };
    catalogFor = provider;
  }
  renderModels();
  renderSampling();
  renderPill();
}

function saveCustom() {
  const s = getSettings();
  const input = $("#customModel");
  const value = input.value.trim();
  const hint = $("#customModelHint");
  if (value && !CUSTOM_MODEL_RE.test(value)) {
    input.classList.add("invalid");
    hint.classList.add("error");
    hint.textContent = "Use letters, numbers and . _ : - / @ only (up to 120 characters).";
    return;
  }
  const customModel = { ...(s.customModel || {}) };
  if (value) customModel[s.provider] = value;
  else delete customModel[s.provider];
  saveSettings({ customModel });
}

export async function initEngine() {
  renderAll();
  await refreshStatus();
  if (!providerReady()) $("#engineCard").open = true;
  loadModels(false);

  $("#provider").addEventListener("change", async (e) => {
    await saveSettings({ provider: e.target.value, model: "" });
    catalog = { seed: getProvider(e.target.value).seed, ids: [], pricing: {}, live: false };
    renderAll();
    loadModels(false);
  });

  $("#model").addEventListener("change", (e) => saveSettings({ model: e.target.value }));

  $("#refreshModels").addEventListener("click", async (e) => {
    const restore = busy(e.currentTarget);
    try {
      await loadModels(true);
      toast(`Loaded ${catalog.ids.length} models from ${getProvider(getSettings().provider).label}.`);
    } catch (err) {
      toastError(err);
    } finally {
      restore();
    }
  });

  const custom = $("#customModel");
  custom.addEventListener("change", saveCustom);
  custom.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveCustom();
    }
  });

  $("#temperature").addEventListener("input", (e) => {
    $("#tempValue").textContent = Number(e.target.value).toFixed(1);
  });
  $("#temperature").addEventListener("change", (e) => saveSettings({ temperature: Number(e.target.value) }));
  $("#effort").addEventListener("change", (e) => saveSettings({ reasoningEffort: e.target.value }));

  $("#enginePill").addEventListener("click", () => {
    if (!providerReady()) {
      switchTab("settings");
      emit("focus-key", getSettings().provider);
      return;
    }
    switchTab("forge");
    const card = $("#engineCard");
    card.open = true;
    card.scrollIntoView({ behavior: "smooth", block: "start" });
    $("#provider").focus({ preventScroll: true });
  });

  on("settings", () => {
    if (catalogFor !== getSettings().provider) {
      catalog = { seed: getProvider(getSettings().provider).seed, ids: [], pricing: {}, live: false };
      loadModels(false);
    }
    renderAll();
  });
  on("models-updated", (provider) => {
    if (provider === getSettings().provider) loadModels(false);
  });
}
