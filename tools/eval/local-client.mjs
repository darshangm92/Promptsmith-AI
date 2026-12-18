// EVL-01: keep local requests completely separate from the paid client.
// Reuse production Auto and the reviewed validation and retry policy.
import { setTimeout as delay } from "node:timers/promises";
import { EvalFailure } from "../../shared/eval/protocol.js";
import { maxRetries } from "../../shared/eval/cost.js";
import { forge, structuredReply, retryable } from "./client.mjs";
import { guard } from "./ollama.mjs";
import { localCall } from "./local-call.mjs";

// EVL-01 B2: use the existing exact-name comparison and abstain on ambiguity.
const canonicalName = name => name.toLowerCase().replace(/[\[\]\s_-]/g, "");
export function exactFacts(c, source, items) {
  return items.map(label => {
    const name = canonicalName(label);
    const matches = c.facts.filter(fact => canonicalName(fact.key) === name);
    const fact = matches.length === 1 ? matches[0] : null;
    return { source, label, method: "code", key: fact?.key ?? null, value: fact?.value ?? "" };
  });
}

export function localClient(session, roles, wait = delay) {
  const attempts = [];
  async function call(context, validate) {
    const { job, label, id } = context;
    const role = roles[job];
    guard(role?.provider === "ollama", "settings_drift");
    let sampling = role;
    for (let attempt = 1; ; attempt++) {
      const event = { seq: attempts.length + 1, id, job, label, attempt, retry: false };
      const send = messages => localCall(session, sampling, event, messages);
      let value, failure;
      try {
        if (job === "forge") {
          if (context.payload.answers?.some(a => a.question.length > 600 || a.answer.length > 1000)) {
            throw new EvalFailure("product", "request_capacity");
          }
          value = await forge(context, event, role, async body => {
            guard(body.model === role.model && body.max_tokens === role.maxTokens &&
              body.temperature === role.options.temperature && body.response_format?.type === "json_object" &&
              !event.model, "settings_drift");
            const content = await send(body.messages);
            return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }],
              usage: { prompt_tokens: event.usage.input, completion_tokens: event.usage.output } }));
          });
        } else {
          const messages = context.system ? [{ role: "system", content: context.system }] : [];
          const text = await send([...messages, { role: "user", content: context.user }]);
          value = job === "answer" ? text : structuredReply(text, event, validate);
          event.normalized = value;
        }
      } catch (err) {
        if (!(err instanceof EvalFailure) || err.kind === "runner") throw err;
        event.error = { kind: err.kind, code: err.code };
        event.retry = attempt <= maxRetries && retryable(job, err);
        if (event.retry) {
          event.retryMs = 1000 * 2 ** (attempt - 1);
          // EVL-01: diversify rejected evaluator replies. Keep the same
          // sampling settings after a transient transport error.
          if (err.kind === "validation" || ["invalid_json", "schema_validation", "empty_response"].includes(err.code)) {
            sampling = { ...role, options: { ...role.options, seed: role.options.seed + attempt,
              temperature: role.options.temperature + attempt / 10 } };
          }
        }
        else failure = err;
      }
      attempts.push(event);
      session.journal.append("attempts", event);
      if (failure) throw failure;
      if (!event.retry) return value;
      if (!session.journal.replaying) await wait(event.retryMs);
    }
  }
  return { call, attempts, resolveFacts: exactFacts, grouped: true, heldUsd: 0 };
}
