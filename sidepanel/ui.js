// UI helpers shared by every panel module: a safe DOM builder (textContent only, never raw HTML),
// icons, toasts, busy buttons, banners, tabs, the settings store and a tiny event bus.

import { STORE, normalizeSettings } from "../shared/constants.js";
import { formatDebugReport } from "../shared/debug.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Build an element. attrs: class, text, dataset, style (object), on<Event> handlers, boolean props
 * (hidden, disabled, checked...), anything else via setAttribute. Children: nodes, strings, arrays.
 */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = String(value);
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key === "style") for (const [p, v] of Object.entries(value)) node.style.setProperty(p, v);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (["hidden", "disabled", "checked", "selected", "open", "value", "required"].includes(key)) node[key] = value;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of [].concat(children ?? [])) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function icon(name, cls = "") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", `ico ${cls}`.trim());
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

export function setIcon(svg, name) {
  svg?.querySelector("use")?.setAttribute("href", `#i-${name}`);
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function clear(node) {
  while (node.firstChild) node.firstChild.remove();
  return node;
}

// ---------- event bus ----------
const bus = new EventTarget();
export function emit(name, detail) {
  bus.dispatchEvent(new CustomEvent(name, { detail }));
}
export function on(name, fn) {
  bus.addEventListener(name, (e) => fn(e.detail));
}

// ---------- toasts ----------
export function toast(message, { action, onAction, tone } = {}) {
  const root = $("#toasts");
  const node = el("div", { class: `toast ${tone ? "tone-" + tone : ""}`, role: tone === "bad" ? "alert" : "status" }, [el("span", { text: message })]);
  let timer;
  const close = () => {
    clearTimeout(timer);
    node.classList.add("leaving");
    setTimeout(() => node.remove(), 200);
  };
  if (action && onAction) {
    node.append(el("button", { type: "button", text: action, onclick: () => { close(); onAction(); } }));
  }
  root.append(node);
  while (root.children.length > 3) root.firstChild.remove();
  timer = setTimeout(close, action ? 5000 : 2600);
  return close;
}

export function toastError(err) {
  toast(err?.message || String(err || "Something went wrong."), { tone: "bad" });
}

// ---------- busy buttons ----------
/** Put a button in a busy state (spinner + label, disabled). Returns a function that restores it. */
export function busy(button, label) {
  if (!button) return () => {};
  const labelNode = button.querySelector("span:not(.tab-dot)") || null;
  const svg = button.querySelector("svg.ico");
  const oldLabel = labelNode ? labelNode.textContent : null;
  const oldIcon = svg?.querySelector("use")?.getAttribute("href");
  button.disabled = true;
  button.classList.add("busy");
  button.setAttribute("aria-busy", "true");
  if (svg) setIcon(svg, "loader");
  if (labelNode && label) labelNode.textContent = label;
  return () => {
    button.disabled = false;
    button.classList.remove("busy");
    button.removeAttribute("aria-busy");
    if (svg && oldIcon) svg.querySelector("use").setAttribute("href", oldIcon);
    if (labelNode && oldLabel !== null) labelNode.textContent = oldLabel;
  };
}

// ---------- banners ----------
const TONE_ICON = { bad: "alert", warn: "alert", good: "check", info: "info" };
export function banner(text, tone = "info", extra = null) {
  return el("div", { class: `banner tone-${tone}`, role: tone === "bad" ? "alert" : null }, [icon(TONE_ICON[tone] || "info"), el("span", { text }), extra]);
}
/**
 * A red banner for a failed job, with a "Copy details" button that copies a plain-text report
 * (message, provider, model, tokens and the raw model reply when there is one).
 * `extra` is an optional node placed before the copy button.
 */
export function errorBanner(err, extra = null) {
  const message = err?.message || String(err || "Something went wrong.");
  const copy = el("button", { class: "btn small", type: "button", title: "Copy the error, model and raw reply for debugging" }, [icon("copy"), el("span", { text: "Copy details" })]);
  copy.addEventListener("click", async () => {
    const ok = await copyText(formatDebugReport(message, err?.details));
    toast(ok ? "Error details copied. Paste them into a bug report or another AI tool." : "Couldn't copy the details.", { tone: ok ? undefined : "bad" });
  });
  return banner(message, "bad", el("div", { class: "banner-actions" }, [extra, copy]));
}
export function showBanner(container, text, tone = "info") {
  clear(container).append(banner(text, tone));
}

// ---------- tabs ----------
export function switchTab(name, { focus = false } = {}) {
  for (const tab of $$(".tab")) {
    const active = tab.dataset.tab === name;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active && focus) tab.focus();
  }
  for (const panel of $$(".panel")) panel.hidden = panel.id !== `panel-${name}`;
  if (name === "result") $(".tab-dot").hidden = true;
  emit("tab", name);
}

export function currentTab() {
  return $(".tab[aria-selected='true']")?.dataset.tab || "forge";
}

// ---------- segmented controls ----------
export function segmented(container, options, value, onChange) {
  clear(container);
  for (const opt of options) {
    const btn = el("button", {
      type: "button", role: "radio", "aria-checked": String(opt.id === value), dataset: { value: opt.id },
      title: opt.title || null, text: opt.label,
    });
    btn.addEventListener("click", () => {
      setSegmented(container, opt.id);
      onChange(opt.id);
    });
    container.append(btn);
  }
  wireSegmentedKeys(container);
}

export function setSegmented(container, value) {
  for (const b of container.querySelectorAll("button")) b.setAttribute("aria-checked", String(b.dataset.value === value));
}

/** Arrow keys move between options inside a segmented radiogroup. */
export function wireSegmentedKeys(container) {
  if (container.dataset.keys) return;
  container.dataset.keys = "1";
  container.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const buttons = [...container.querySelectorAll("button")];
    const i = buttons.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = buttons[(i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
    next.focus();
    next.click();
  });
}

// ---------- settings store ----------
let settings = normalizeSettings({});

export async function loadSettings() {
  const data = await chrome.storage.local.get(STORE.SETTINGS);
  settings = normalizeSettings(data[STORE.SETTINGS]);
  emit("settings", settings);
  return settings;
}

export function getSettings() {
  return settings;
}

export async function saveSettings(patch) {
  settings = normalizeSettings({ ...settings, ...patch });
  await chrome.storage.local.set({ [STORE.SETTINGS]: settings });
  emit("settings", settings);
  return settings;
}

/** Keep in step when the worker changes settings (for example "Remember keys"). */
export function watchSettings() {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[STORE.SETTINGS]) return;
    const next = normalizeSettings(changes[STORE.SETTINGS].newValue);
    if (JSON.stringify(next) === JSON.stringify(settings)) return;
    settings = next;
    emit("settings", settings);
  });
}

// ---------- messaging ----------
/** Short request to the service worker. Resolves with the reply or throws an Error with a friendly message. */
export async function send(type, payload = {}) {
  let reply;
  try {
    reply = await chrome.runtime.sendMessage({ type, ...payload });
  } catch {
    throw new Error("PromptSmith's background service didn't answer. Try again in a moment.");
  }
  if (!reply) throw new Error("PromptSmith's background service didn't answer. Try again in a moment.");
  if (!reply.ok) throw Object.assign(new Error(reply.error || "Something went wrong."), { status: reply.status });
  return reply;
}

// ---------- small formatters ----------
export function fmtNum(n) {
  return Number(n || 0).toLocaleString("en-US");
}

export function timeAgo(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  return new Date(ts).toLocaleDateString();
}

export function wordsAndTokens(text) {
  const t = String(text || "");
  const words = t.trim() ? t.trim().split(/\s+/).length : 0;
  return `${fmtNum(words)} ${words === 1 ? "word" : "words"} · ~${fmtNum(Math.ceil(t.length / 4))} tokens`;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = el("textarea", { style: { position: "fixed", opacity: "0" } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export function downloadFile(name, text, type = "text/markdown") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- theme ----------
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

export function applyTheme(theme) {
  const resolved = theme === "light" || theme === "dark" ? theme : darkQuery.matches ? "dark" : "light";
  document.documentElement.dataset.theme = resolved;
  const svg = $("#themeToggle svg");
  setIcon(svg, resolved === "dark" ? "sun" : "moon");
  $("#themeToggle")?.setAttribute("aria-label", resolved === "dark" ? "Switch to light theme" : "Switch to dark theme");
  return resolved;
}

export function initTheme() {
  applyTheme(getSettings().theme);
  darkQuery.addEventListener("change", () => applyTheme(getSettings().theme));
  on("settings", (s) => applyTheme(s.theme));
  $("#themeToggle").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    saveSettings({ theme: next });
  });
}

// ---------- forged entries (psCurrent and psHistory) ----------
export async function getCurrentEntry() {
  return (await chrome.storage.local.get(STORE.CURRENT))[STORE.CURRENT] || null;
}

export async function getHistory() {
  return (await chrome.storage.local.get(STORE.HISTORY))[STORE.HISTORY] || [];
}

export async function setHistory(list) {
  await chrome.storage.local.set({ [STORE.HISTORY]: list });
}

export async function setCurrentEntry(entry) {
  await chrome.storage.local.set({ [STORE.CURRENT]: entry });
}

/** Save changes to an entry (star, filled values) in psCurrent and in the Library. */
export async function saveEntryChanges(entry) {
  const data = await chrome.storage.local.get([STORE.CURRENT, STORE.HISTORY]);
  const writes = {};
  if (data[STORE.CURRENT]?.id === entry.id) writes[STORE.CURRENT] = entry;
  const history = data[STORE.HISTORY] || [];
  const i = history.findIndex((e) => e.id === entry.id);
  if (i >= 0) {
    history[i] = entry;
    writes[STORE.HISTORY] = history;
  }
  if (Object.keys(writes).length) await chrome.storage.local.set(writes);
}
