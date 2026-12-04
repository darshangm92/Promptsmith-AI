// Page bridge: grab text from the active tab, insert a prompt into a chat box, open a chat site
// and pre-fill it, and pick up the context-menu handoff (psPending). Uses chrome.scripting only;
// there are no content scripts. Never presses send on a chat site.

import { STORE, PENDING_MAX_AGE_MS } from "../shared/constants.js";

const NO_ACCESS = "Chrome doesn't let extensions read this kind of page (chrome://, the Web Store, PDFs). Open a normal web page.";
const ASK_AGAIN = "Click the button again to let PromptSmith access this page.";
const ALL_SITES = { origins: ["https://*/*", "http://*/*"] };

// ---------- injected functions (self-contained: they run inside the web page) ----------

function grabInPage() {
  const SELECTOR = '#prompt-textarea, div.ProseMirror[contenteditable="true"], rich-textarea [contenteditable="true"], textarea[name="prompt"], div[contenteditable="true"][role="textbox"], textarea';
  const isField = (n) => !!n && (n.tagName === "TEXTAREA" || (n.tagName === "INPUT" && /^(text|search|url|email|)$/i.test(n.type || "")) || n.isContentEditable);
  const active = document.activeElement;
  if (isField(active) && (active.tagName === "TEXTAREA" || active.tagName === "INPUT") && active.selectionEnd > active.selectionStart) {
    return { text: active.value.slice(active.selectionStart, active.selectionEnd).trim(), source: "selection" };
  }
  const selection = String(window.getSelection ? window.getSelection() : "").trim();
  if (selection) return { text: selection, source: "selection" };
  const node = isField(active) ? active : document.querySelector(SELECTOR);
  if (!node) return { text: "", source: "" };
  const text = String(node.isContentEditable ? node.innerText : node.value || "").trim();
  return { text, source: node === active ? "focused text box" : node.isContentEditable ? "chat box" : "text box" };
}

function insertInPage(text) {
  const SELECTOR = '#prompt-textarea, div.ProseMirror[contenteditable="true"], rich-textarea [contenteditable="true"], textarea[name="prompt"], div[contenteditable="true"][role="textbox"], textarea';
  const isField = (n) => !!n && (n.tagName === "TEXTAREA" || (n.tagName === "INPUT" && /^(text|search|url|email|)$/i.test(n.type || "")) || n.isContentEditable);
  const active = document.activeElement;
  const node = isField(active) ? active : document.querySelector(SELECTOR);
  if (!node) return false;
  node.focus();
  if (node.isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(node);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    let ok = false;
    try {
      ok = document.execCommand("insertText", false, text);
    } catch (e) {
      ok = false;
    }
    const probe = text.trim().split("\n")[0].slice(0, 24);
    if (!ok || (probe && !node.innerText.includes(probe))) {
      node.innerText = text;
      node.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    }
    return true;
  }
  const proto = node.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
  setter.call(node, text);
  node.dispatchEvent(new Event("input", { bubbles: true }));
  node.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

// ---------- tab access ----------

function isWebUrl(url) {
  return /^https?:\/\//i.test(url || "");
}

/** The active tab, if we can script it. Asks for site access when Chrome hides the URL. */
export async function getAccessibleTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) throw new Error("Couldn't find the current tab. Click into the page and try again.");
  if (tab.url) {
    if (!isWebUrl(tab.url)) throw new Error(NO_ACCESS);
    return tab;
  }
  let granted = false;
  try {
    granted = await chrome.permissions.request(ALL_SITES);
  } catch {
    throw new Error(ASK_AGAIN);
  }
  if (!granted) throw new Error("PromptSmith needs permission to read this page. Nothing was read.");
  const [again] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!again?.url || !isWebUrl(again.url)) throw new Error(NO_ACCESS);
  return again;
}

async function runIn(tabId, func, args = []) {
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
    return res?.result;
  } catch (err) {
    const msg = String(err?.message || "");
    if (/cannot access|cannot be scripted|chrome:\/\/|extensions gallery|permission/i.test(msg)) throw new Error(NO_ACCESS);
    throw new Error("Couldn't reach the page. Reload it and try again.");
  }
}

/** Grab text from the active tab: selection, then focused field, then a known chat box. */
export async function grabFromActiveTab() {
  const tab = await getAccessibleTab();
  return grabFromTab(tab.id);
}

export async function grabFromTab(tabId) {
  const got = await runIn(tabId, grabInPage);
  if (!got || !got.text) throw new Error("Nothing to grab. Select some text or click into the page's text box first.");
  return got;
}

/** Insert text into the active tab's chat box or focused field. */
export async function insertIntoActiveTab(text) {
  const tab = await getAccessibleTab();
  const ok = await runIn(tab.id, insertInPage, [text]);
  if (!ok) throw new Error("Couldn't find a text box on this page. The prompt is on your clipboard, so press Ctrl+V.");
  return true;
}

function waitForComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") done();
    };
    const timer = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => {
      if (t?.status === "complete") done();
    }).catch(done);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Open a chat site in a new tab and pre-fill the prompt. Returns true when it was placed. */
export async function openAndFill(url, text) {
  const tab = await chrome.tabs.create({ url });
  await waitForComplete(tab.id);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: insertInPage, args: [text] });
      if (res?.result) return true;
    } catch {
      // Page still loading or not scriptable yet; try again.
    }
    await sleep(900);
  }
  return false;
}

// ---------- context-menu handoff ----------

/**
 * Read psPending (written by the context menu) and hand it to the Forge box.
 * onText(text, kind) is called with kind "selection" or "field".
 */
export function watchPending(onText, onError) {
  const take = async (pending) => {
    if (!pending || typeof pending !== "object") return;
    await chrome.storage.session.remove(STORE.PENDING);
    if (Date.now() - (pending.at || 0) > PENDING_MAX_AGE_MS) return;
    if (pending.text && pending.text.trim()) {
      onText(pending.text, "selection");
      return;
    }
    if (typeof pending.tabId === "number") {
      try {
        const got = await grabFromTab(pending.tabId);
        onText(got.text, "field");
      } catch (err) {
        onError?.(err);
      }
    }
  };
  chrome.storage.session.get(STORE.PENDING).then((d) => take(d[STORE.PENDING]));
  chrome.storage.session.onChanged.addListener((changes) => {
    if (changes[STORE.PENDING]?.newValue) take(changes[STORE.PENDING].newValue);
  });
}
