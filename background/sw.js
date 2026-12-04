// Service worker entry. All listeners are registered at the top level (MV3 requirement).
// Routes short messages (status, models, keys), long jobs over the "ps:job" port, and the context menu.
// Every message and port is checked: it must come from this extension's own pages.

import { MSG, JOB_PORT, STORE } from "../shared/constants.js";
import { getProvider } from "../shared/providers.js";
import { providerStatus, setKey, clearKeys, setRemember, redactSecrets } from "./settings.js";
import { listModels, refreshModels } from "./models.js";
import { handleJobPort, markInterrupted } from "./jobs.js";

const MENU_ID = "promptsmith-optimize";

/**
 * Accept only our own extension pages. Do not reject on sender.tab: the panel page is sometimes
 * opened in a normal tab (tests, debugging), and a sender.tab rule silently breaks every call.
 */
function isTrusted(sender) {
  return !!sender && sender.id === chrome.runtime.id &&
    typeof sender.url === "string" && sender.url.startsWith(chrome.runtime.getURL(""));
}

async function setupExtension() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.warn("PromptSmith: could not set panel behavior", err);
  }
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: MENU_ID, title: "Forge with PromptSmith AI", contexts: ["selection", "editable"] });
}

chrome.runtime.onInstalled.addListener(() => {
  setupExtension();
});

chrome.runtime.onStartup.addListener(() => {
  setupExtension();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab) return;
  // Open the panel first, synchronously: it only works inside the click gesture.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch((err) => console.warn("PromptSmith: could not open the side panel", err));
  chrome.storage.session.set({
    [STORE.PENDING]: { text: String(info.selectionText || "").slice(0, 20000), tabId: tab.id, at: Date.now() },
  });
});

async function handleMessage(msg) {
  switch (msg.type) {
    case MSG.STATUS:
      return { providers: await providerStatus() };
    case MSG.MODELS:
      return await listModels(msg.provider, !!msg.refresh);
    case MSG.TEST_KEY: {
      const entry = await refreshModels(msg.provider);
      return { count: entry.ids.length };
    }
    case MSG.SET_KEY:
      if (!getProvider(msg.provider)) throw new Error("Unknown provider.");
      await setKey(msg.provider, msg.key);
      return { saved: true };
    case MSG.CLEAR_KEYS:
      await clearKeys();
      return { cleared: true };
    case MSG.SET_REMEMBER:
      await setRemember(!!msg.remember);
      return { remember: !!msg.remember };
    default:
      throw new Error("Unknown request.");
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!isTrusted(sender) || !msg || typeof msg.type !== "string" || !msg.type.startsWith("ps:")) return false;
  handleMessage(msg)
    .then((data) => sendResponse({ ok: true, ...data }))
    .catch(async (err) => sendResponse({ ok: false, status: err?.status || 0, error: await redactSecrets(err?.message || "Something went wrong.") }));
  return true;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== JOB_PORT || !isTrusted(port.sender)) {
    port.disconnect();
    return;
  }
  handleJobPort(port);
});

markInterrupted().catch(() => {});
