// fetch wrapper for provider APIs: timeout via AbortController, friendly error mapping and key redaction.
// Pure (no chrome.* calls) so adapter tests can import HttpError.

export class HttpError extends Error {
  constructor(status, message, upstream) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.upstream = upstream || null;
  }
}

const KEY_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~+\/=\-]+/gi,
  /\b(sk|gsk|xai|sk-ant|sk-or)[-_][A-Za-z0-9_\-]{8,}/g,
  /\bAIza[0-9A-Za-z_\-]{20,}/g,
];

/** Remove every given secret and anything that looks like a key or bearer token. */
export function redact(text, secrets = []) {
  let out = String(text ?? "");
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.split(s).join("[redacted]");
  }
  for (const re of KEY_PATTERNS) {
    out = out.replace(re, (m) => (/^bearer/i.test(m) ? "Bearer [redacted]" : "[redacted]"));
  }
  return out;
}

function detailFrom(data, text) {
  if (data && typeof data === "object") {
    const e = Array.isArray(data) ? data[0]?.error || data[0] : data.error ?? data;
    if (typeof e === "string") return e;
    if (e && typeof e.message === "string") return e.message;
    if (typeof data.message === "string") return data.message;
    if (typeof data.detail === "string") return data.detail;
  }
  return String(text || "").slice(0, 300) || "no details";
}

function upstreamFrom(data) {
  if (!data || typeof data !== "object") return null;
  const e = Array.isArray(data) ? data[0]?.error : data.error;
  if (e && typeof e === "object") return { param: e.param ?? null, code: e.code ?? e.type ?? null, message: e.message ?? "" };
  return { param: null, code: null, message: typeof e === "string" ? e : data.message || "" };
}

function mapStatus(label, status, detail) {
  if (status === 401 || status === 403) return `${label} ${status}: the API key was rejected. Check it in Settings.`;
  if (status === 404) return `${label} 404: model not found (${detail})`;
  if (status === 429) return `${label} 429: rate limit or quota reached. Wait a moment or check your plan.`;
  return `${label} ${status}: ${detail}`;
}

async function request(method, url, { headers = {}, body, timeoutMs = 30000, label = "Provider", secrets = [] } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      credentials: "omit",
    });
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === "AbortError") {
      throw new HttpError(408, `${label}: request timed out after ${Math.round(timeoutMs / 1000)} s. Try a faster model or raise the timeout in Settings > Advanced.`);
    }
    throw new HttpError(0, `${label}: could not reach the API. Check your connection and try again.`, { message: redact(err?.message, secrets) });
  }
  let text = "";
  try {
    text = await res.text();
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === "AbortError") {
      throw new HttpError(408, `${label}: request timed out after ${Math.round(timeoutMs / 1000)} s. Try a faster model or raise the timeout in Settings > Advanced.`);
    }
    throw new HttpError(0, `${label}: the connection dropped while reading the reply.`);
  }
  clearTimeout(timer);
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const detail = redact(detailFrom(data, text), secrets);
    const upstream = upstreamFrom(data);
    if (upstream) upstream.message = redact(upstream.message, secrets);
    throw new HttpError(res.status, redact(mapStatus(label, res.status, detail), secrets), upstream);
  }
  if (data === null) throw new HttpError(502, `${label}: the reply was not JSON.`);
  return data;
}

export function postJson(url, opts) {
  return request("POST", url, opts);
}

export function getJson(url, opts) {
  return request("GET", url, opts);
}
