// Debug reports for failed jobs. The worker attaches `details` to an error; the panel's
// "Copy details" button turns them into plain text that can be pasted into a bug report
// or another AI tool. API keys are redacted by the worker before details leave it.

export const MAX_RAW_REPLY_CHARS = 20000;

/** Clip a raw model reply so a report stays a reasonable size. */
export function clipRaw(text, max = MAX_RAW_REPLY_CHARS) {
  const s = String(text ?? "");
  return s.length > max ? `${s.slice(0, max)}\n…[clipped ${s.length - max} more characters]` : s;
}

const FIELD_ORDER = [
  ["time", "Time"], ["job", "Job"], ["pass", "Pass"], ["provider", "Provider"], ["model", "Model"],
  ["status", "HTTP status"], ["truncated", "Cut off at max tokens"], ["maxTokens", "Max tokens setting"],
  ["inputTokens", "Input tokens"], ["outputTokens", "Output tokens"], ["reasoningTokens", "Reasoning tokens"],
  ["replyChars", "Reply length (chars)"], ["cause", "Underlying error"], ["extension", "Extension version"],
];

/** Plain-text report: the message, the known fields, then the raw reply in a fence. */
export function formatDebugReport(message, details = {}) {
  const d = details && typeof details === "object" ? details : {};
  const lines = ["PromptSmith AI error report", "", `Error: ${message || "Unknown error"}`, ""];
  for (const [key, label] of FIELD_ORDER) {
    const v = d[key];
    if (v === undefined || v === null || v === "") continue;
    lines.push(`- ${label}: ${v}`);
  }
  if (typeof d.rawReply === "string") {
    lines.push("", "Raw model reply:", "```", d.rawReply || "(empty)", "```");
  }
  return lines.join("\n");
}
