// Client side of long jobs (optimize, test drive). Each job opens a "ps:job" port, pings every 20 s
// so the MV3 worker is not killed, and resolves with the result or rejects with a friendly error.

import { JOB_PORT, JOB_PING_MS } from "../shared/constants.js";

const INTERRUPTED = "The request was interrupted. Try again.";

export function runJob(kind, payload, { onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const id = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    let port;
    try {
      port = chrome.runtime.connect({ name: JOB_PORT });
    } catch {
      reject(new Error(INTERRUPTED));
      return;
    }
    let settled = false;
    const ping = setInterval(() => {
      try {
        port.postMessage({ type: "ping" });
      } catch {
        // The disconnect handler reports the failure.
      }
    }, JOB_PING_MS);

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearInterval(ping);
      try {
        port.disconnect();
      } catch {
        // Already closed.
      }
      fn(value);
    };

    port.onMessage.addListener((msg) => {
      if (!msg || msg.id !== id) return;
      if (msg.type === "progress") {
        onProgress?.(msg.stage);
        return;
      }
      if (msg.ok) finish(resolve, msg.result);
      else finish(reject, Object.assign(new Error(msg.error || "Something went wrong. Try again."), { status: msg.status, details: msg.details }));
    });

    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      finish(reject, new Error(INTERRUPTED));
    });

    port.postMessage({ id, kind, payload });
  });
}
