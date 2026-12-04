// Long-running jobs over the "ps:job" port. The panel sends {id, kind, payload} and pings every 20 s
// so the MV3 worker stays alive. We reply with progress events and a final {id, ok, ...}.
// Optimize results are saved here, so they survive the panel closing mid-run.

import { STORE, JOB_KIND } from "../shared/constants.js";
import { trimHistory } from "../shared/result.js";
import { runOptimize } from "./optimize.js";
import { runTestDrive } from "./testdrive.js";
import { getSettings, redactSecrets } from "./settings.js";

function safePost(port, msg) {
  try {
    port.postMessage(msg);
  } catch {
    // The panel closed; the result is still saved for optimize jobs.
  }
}

/** Details for the panel's "Copy details" button. Keys are redacted from every field. */
async function debugDetails(err, kind, payload) {
  const details = {
    time: new Date().toISOString(),
    job: kind,
    pass: payload?.pass,
    status: err?.status || undefined,
    extension: chrome.runtime.getManifest?.().version,
    ...(err?.details && typeof err.details === "object" ? err.details : {}),
  };
  try {
    return JSON.parse(await redactSecrets(JSON.stringify(details)));
  } catch {
    return { time: details.time, job: kind };
  }
}

/** Write psCurrent and, for optimized results, push to the Library. */
export async function saveEntry(entry) {
  const settings = await getSettings();
  const writes = { [STORE.CURRENT]: entry };
  if (entry.result.status === "optimized" && settings.keepHistory) {
    const data = await chrome.storage.local.get(STORE.HISTORY);
    const history = (data[STORE.HISTORY] || []).filter((e) => e.id !== entry.id);
    writes[STORE.HISTORY] = trimHistory([entry, ...history], settings.historyLimit);
  }
  await chrome.storage.local.set(writes);
}

/** On worker start, a job note left behind means the worker died mid-run. */
export async function markInterrupted() {
  const data = await chrome.storage.session.get(STORE.JOB);
  const job = data[STORE.JOB];
  if (job && job.state === "running") {
    await chrome.storage.session.set({ [STORE.JOB]: { ...job, state: "interrupted" } });
  }
}

async function runJob(port, { id, kind, payload }) {
  await chrome.storage.session.set({ [STORE.JOB]: { id, kind, state: "running", startedAt: Date.now() } });
  const progress = (stage) => safePost(port, { id, type: "progress", stage });
  try {
    let result;
    if (kind === JOB_KIND.OPTIMIZE) {
      result = await runOptimize(payload, progress);
      await saveEntry(result);
    } else if (kind === JOB_KIND.TEST_DRIVE) {
      result = await runTestDrive(payload, progress);
    } else {
      throw Object.assign(new Error("Unknown job."), { status: 400 });
    }
    safePost(port, { id, ok: true, result });
  } catch (err) {
    const error = await redactSecrets(err?.message || "Something went wrong. Try again.");
    const details = await debugDetails(err, kind, payload);
    safePost(port, { id, ok: false, status: err?.status || 0, error, details });
  } finally {
    await chrome.storage.session.remove(STORE.JOB);
  }
}

export function handleJobPort(port) {
  port.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== "object" || msg.type === "ping") return;
    if (typeof msg.id !== "string" || typeof msg.kind !== "string") return;
    runJob(port, msg);
  });
}
