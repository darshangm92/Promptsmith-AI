// EVL-01: one native Ollama request per recorded attempt. Both the trial
// and baseline go through the same transport, schema and reply checks.
import { EvalFailure } from "../../shared/eval/protocol.js";
import { stripThink } from "../../background/llm/providers/compat.js";
import { chatBody, guard } from "./ollama.mjs";

export async function localCall(session, role, event, messages) {
  const { host, pins, journal } = session;
  const { id, job, label, attempt } = event;
  const body = chatBody(role, job, messages);
  const replay = journal.replaying;
  const reply = await journal.exchange({ id, job, label, attempt, body }, async () => {
    guard(!session.paused, "paused");
    return host.prepare(pins, body, session.warmup);
  }, () => host.chat(body, role.timeoutMs));
  const fail = code => { throw new EvalFailure("provider", code); };
  if (reply.skipped) fail("context_capacity");
  const { raw, status, error, context, latencyMs } = reply;
  if (!replay) {
    try {
      await host.verify(pins, role.model, role.options, context.required);
    } catch (err) {
      // Do not let a reverted tag turn a known mismatched reply into evidence.
      if (err instanceof EvalFailure) journal.append("invalidated", { code: err.code });
      throw err;
    }
  }
  Object.assign(event, { model: role.model, context, latencyMs, status, reservedUsd: 0, estimatedUsd: 0, reportedUsd: 0 });
  if (error) fail(error);
  guard(status < 300 || status >= 400, "redirect_refused");
  if (status !== 200) {
    if (status >= 400 && /context|truncat/i.test(raw)) fail("context_rejected");
    fail(status >= 500 ? "availability" : "request_rejected");
  }
  let data;
  try { data = JSON.parse(raw); } catch { fail("invalid_json"); }
  guard(data?.model === role.model && !data.remote_model && !data.remote_host, "model_mismatch");
  const { prompt_eval_count: input, eval_count: output, eval_duration: ns } = data;
  if (data.truncated) fail("context_rejected");
  guard(Number.isSafeInteger(input) && input > 0, "context_usage");
  if (input + role.maxTokens > context.loaded) fail("context_capacity");
  guard(Number.isSafeInteger(output) && output >= 0 && output <= role.maxTokens, "output_usage");
  event.usage = { input, output, ns, promptNs: data.prompt_eval_duration };
  if (data.done_reason === "length") fail("truncated");
  if (!data.done || data.done_reason !== "stop" || typeof data.message?.content !== "string") fail("schema_validation");
  event.text = stripThink(data.message.content);
  if (!event.text) fail("empty_response");
  return event.text;
}
