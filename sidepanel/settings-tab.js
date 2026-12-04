// Settings tab: API keys (sent once, never read back), Ollama setup, key storage, appearance,
// library options, advanced limits and shortcuts.

import { MSG, DEFAULT_SETTINGS } from "../shared/constants.js";
import { PROVIDERS } from "../shared/providers.js";
import { trimHistory } from "../shared/result.js";
import { el, $, clear, icon, toast, toastError, busy, banner, send, on, emit, getSettings, saveSettings, setSegmented, wireSegmentedKeys, getHistory, setHistory } from "./ui.js";
import { refreshStatus, getStatus } from "./engine.js";

const MASK = "•".repeat(28);
const rows = new Map(); // provider -> {input, state, show, msg}

function keyRow(id) {
  const cfg = PROVIDERS[id];
  const input = el("input", {
    class: "input", type: "password", id: `key-${id}`, autocomplete: "off", spellcheck: "false", maxlength: "512",
    placeholder: `Paste your ${cfg.label} key`, "aria-label": `${cfg.label} API key`,
  });
  const state = el("span", { class: "key-state", text: "Not set" });
  const show = el("button", { class: "btn small", type: "button" }, [el("span", { text: "Show" })]);
  const saveBtn = el("button", { class: "btn btn-primary small", type: "button" }, [icon("check"), el("span", { text: "Save" })]);
  const testBtn = el("button", { class: "btn small", type: "button" }, [icon("play"), el("span", { text: "Test" })]);
  const msg = el("div", { class: "banner-area key-msg", "aria-live": "polite" });

  // Typing or pasting over the saved mask replaces it.
  input.addEventListener("beforeinput", () => {
    if (input.dataset.masked === "1") {
      input.value = "";
      input.dataset.masked = "";
      show.disabled = false;
    }
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveBtn.click();
    }
  });
  show.addEventListener("click", () => {
    const hidden = input.type === "password";
    input.type = hidden ? "text" : "password";
    show.querySelector("span").textContent = hidden ? "Hide" : "Show";
  });
  saveBtn.addEventListener("click", () => saveKey(id, saveBtn));
  testBtn.addEventListener("click", () => testKey(id, testBtn));

  rows.set(id, { input, state, show, msg, testBtn });
  return el("div", { class: "key-row" }, [
    el("div", { class: "key-head" }, [
      el("div", {}, [el("div", { class: "key-label", text: cfg.label }), el("div", { class: "key-tagline", text: cfg.tagline })]),
      state,
    ]),
    el("div", { class: "key-controls" }, [input, show, saveBtn, testBtn]),
    el("a", { class: "key-link", href: cfg.keyUrl, target: "_blank", rel: "noopener noreferrer", text: "Get a key ↗" }),
    msg,
  ]);
}

function paintRows() {
  const status = getStatus();
  for (const [id, row] of rows) {
    const saved = !!status[id];
    row.state.textContent = saved ? "Saved" : "Not set";
    row.state.classList.toggle("saved", saved);
    if (saved && (row.input.dataset.masked === "1" || !row.input.value)) {
      row.input.value = MASK;
      row.input.dataset.masked = "1";
      row.input.type = "password";
      row.show.querySelector("span").textContent = "Show";
      row.show.disabled = true;
    } else if (!saved && row.input.dataset.masked === "1") {
      row.input.value = "";
      row.input.dataset.masked = "";
      row.show.disabled = false;
    }
    row.testBtn.disabled = !saved;
  }
  const others = Object.keys(PROVIDERS).filter((id) => id !== "groq" && PROVIDERS[id].needsKey !== false);
  const n = others.filter((id) => status[id]).length;
  $("#moreProvidersTitle").textContent = `More providers (${n}/${others.length})`;
  if (n > 0) $("#moreProviders").open = true;
}

async function runTest(id) {
  const row = rows.get(id);
  try {
    const reply = await send(MSG.TEST_KEY, { provider: id });
    clear(row.msg).append(banner(`Key works. ${reply.count} models available, now listed in the Engine card.`, "good"));
    emit("models-updated", id);
  } catch (err) {
    clear(row.msg).append(banner(err.message, "bad"));
  }
}

async function saveKey(id, button) {
  const row = rows.get(id);
  if (row.input.dataset.masked === "1") {
    toast("This key is already saved. Paste a new one to replace it.");
    return;
  }
  const key = row.input.value;
  const restore = busy(button, "Saving…");
  clear(row.msg);
  try {
    await send(MSG.SET_KEY, { provider: id, key });
    row.input.value = "";
    await refreshStatus();
    paintRows();
    button.querySelector("span").textContent = "Testing…";
    await runTest(id);
  } catch (err) {
    clear(row.msg).append(banner(err.message || "Could not save the key.", "bad"));
  } finally {
    restore();
  }
}

async function testKey(id, button) {
  const restore = busy(button, "Testing…");
  clear(rows.get(id).msg);
  try {
    await runTest(id);
  } finally {
    restore();
  }
}

function initKeys() {
  $("#groqKeyRow").append(keyRow("groq"));
  const more = $("#moreKeys");
  for (const id of Object.keys(PROVIDERS)) {
    if (id === "groq" || PROVIDERS[id].needsKey === false) continue;
    more.append(keyRow(id));
  }
  paintRows();
  on("status", paintRows);
  on("focus-key", (id) => {
    const row = rows.get(id);
    if (id === "ollama") {
      $("#ollamaCard").open = true;
      $("#ollamaCard").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (!row) return;
    if (id !== "groq") $("#moreProviders").open = true;
    row.input.scrollIntoView({ behavior: "smooth", block: "center" });
    row.input.focus({ preventScroll: true });
  });
}

function initOllama() {
  $("#ollamaTest").addEventListener("click", async (e) => {
    const restore = busy(e.currentTarget, "Testing…");
    const area = clear($("#ollamaResult"));
    try {
      const reply = await send(MSG.TEST_KEY, { provider: "ollama" });
      area.append(banner(reply.count
        ? `Ollama is running. ${reply.count} model${reply.count === 1 ? "" : "s"} on your machine, now listed in the Engine card.`
        : "Ollama is running but has no models yet. Run: ollama pull llama3.2", reply.count ? "good" : "warn"));
      emit("models-updated", "ollama");
    } catch (err) {
      area.append(banner(err.message, "bad"));
    } finally {
      restore();
    }
  });
}

function initStorage() {
  const remember = $("#rememberKeys");
  remember.checked = getSettings().rememberKeys;
  remember.addEventListener("change", async () => {
    try {
      await send(MSG.SET_REMEMBER, { remember: remember.checked });
      toast(remember.checked ? "Keys will be remembered in this browser." : "Keys will be forgotten when the browser closes.");
    } catch (err) {
      remember.checked = !remember.checked;
      toastError(err);
    }
  });
  $("#clearKeys").addEventListener("click", async (e) => {
    if (!confirm("Remove every saved API key from this browser?")) return;
    const restore = busy(e.currentTarget, "Clearing…");
    try {
      await send(MSG.CLEAR_KEYS);
      for (const row of rows.values()) clear(row.msg);
      await refreshStatus();
      toast("All keys cleared.");
    } catch (err) {
      toastError(err);
    } finally {
      restore();
    }
  });
}

function paintAppearance() {
  const s = getSettings();
  setSegmented($("#themeSeg"), s.theme);
  $("#keepHistory").checked = s.keepHistory;
  if (document.activeElement !== $("#historyLimit")) $("#historyLimit").value = String(s.historyLimit);
  $("#showDetails").checked = s.showDetails;
  $("#rememberKeys").checked = s.rememberKeys;
}

function initAppearance() {
  const seg = $("#themeSeg");
  wireSegmentedKeys(seg);
  for (const b of seg.querySelectorAll("button")) b.addEventListener("click", () => saveSettings({ theme: b.dataset.value }));
  $("#keepHistory").addEventListener("change", (e) => saveSettings({ keepHistory: e.target.checked }));
  $("#showDetails").addEventListener("change", (e) => saveSettings({ showDetails: e.target.checked }));
  $("#historyLimit").addEventListener("change", async (e) => {
    const s = await saveSettings({ historyLimit: e.target.value });
    e.target.value = String(s.historyLimit);
    const history = await getHistory();
    const trimmed = trimHistory(history, s.historyLimit);
    if (trimmed.length < history.length) await setHistory(trimmed);
  });
  paintAppearance();
  on("settings", paintAppearance);
}

function paintAdvanced() {
  const a = getSettings().advanced;
  $("#advTimeout").value = String(Math.round(a.timeoutMs / 1000));
  $("#advMaxTokens").value = String(a.maxTokens);
  $("#advReasoning").value = String(a.reasoningMaxTokens);
}

function initAdvanced() {
  paintAdvanced();
  $("#advSave").addEventListener("click", async () => {
    const s = await saveSettings({
      advanced: {
        timeoutMs: Number($("#advTimeout").value) * 1000,
        maxTokens: Number($("#advMaxTokens").value),
        reasoningMaxTokens: Number($("#advReasoning").value),
      },
    });
    paintAdvanced();
    toast(`Saved. Timeout ${Math.round(s.advanced.timeoutMs / 1000)} s, max ${s.advanced.maxTokens} tokens, reasoning ${s.advanced.reasoningMaxTokens}.`);
  });
  $("#advReset").addEventListener("click", async () => {
    await saveSettings({ advanced: { ...DEFAULT_SETTINGS.advanced } });
    paintAdvanced();
    toast("Advanced settings are back to the defaults.");
  });
}

export async function initSettings() {
  initKeys();
  initOllama();
  initStorage();
  initAppearance();
  initAdvanced();
  $("#openShortcuts").addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));
}
