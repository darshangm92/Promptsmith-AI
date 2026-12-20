// EVL-01: every cohort retains its original denominator. Missing judgments
// are failures. Only consistently decided pairs enter the Wilson interval.
import { pairs, scoringPolicy } from "./protocol.js";

export function wilson(wins, n) {
  if (!n) return null;
  const z = 1.959963984540054;
  const p = wins / n;
  const center = p + z * z / (2 * n);
  const width = z * Math.sqrt((p * (1 - p) + z * z / (4 * n)) / n);
  const scale = 1 + z * z / n;
  return [Math.max(0, (center - width) / scale), Math.min(1, (center + width) / scale)];
}

export function usageSummary(events) {
  const sent = events.filter(e => e.reservedUsd !== undefined);
  const missing = sent.filter(e => !e.usage).map(e => e.seq);
  const reported = sent.filter(e => e.reportedUsd != null);
  return {
    calls: sent.length, retries: sent.filter(e => e.attempt > 1).length,
    input: sent.reduce((n, e) => n + (e.usage?.input ?? 0), 0),
    output: sent.reduce((n, e) => n + (e.usage?.output ?? 0), 0),
    latencyMs: sent.reduce((n, e) => n + e.latencyMs, 0),
    missingUsageAttempts: missing,
    usageEstimateUsd: sent.reduce((n, e) => n + (e.estimatedUsd ?? 0), 0),
    reportedCalls: reported.length,
    reportedSubtotalUsd: reported.length ? reported.reduce((n, e) => n + e.reportedUsd, 0) : null,
    actualUsd: reported.length && reported.length === sent.length ? reported.reduce((n, e) => n + e.reportedUsd, 0) : null,
  };
}

function comparison(rows, pair, attempts) {
  const ids = predicate => rows.filter(row => predicate(row.comparisons[pair])).map(row => row.id);
  const count = result => ids(c => c.outcome === result).length;
  const wins = count("win");
  const losses = count("loss");
  const ties = count("tie");
  const decided = wins + losses;
  const covered = decided + ties;
  const interval95 = wilson(wins, decided);
  const changed = ids(c => c.changed);
  const overrides = ids(c => c.overrideReason);
  return {
    total: rows.length, covered, wins, losses, ties, failures: rows.length - covered,
    excluded: ids(c => c.outcome === "failure"), orderChanges: changed,
    orderChangeRate: covered ? changed.length / covered : null,
    deterministicOverrides: overrides.length, overrideIds: overrides,
    judgeDisagreements: rows.reduce((n, row) => n + (row.comparisons[pair].judgeDisagreements ?? 0), 0),
    disagreementIds: ids(c => c.judgeDisagreements),
    inconclusiveVotes: ids(c => c.inconclusive), decided, winShare: decided ? wins / decided : null,
    interval95, conclusion: !interval95 || (interval95[0] <= 0.5 && interval95[1] >= 0.5) ?
      "inconclusive" : interval95[0] > 0.5 ? "ahead" : "behind",
    judgeUsage: usageSummary(attempts.filter(a => a.job === "judge" &&
      (a.label === pair || a.label === pair[1] + pair[0]))),
  };
}

function cohort(rows, attempts) {
  const failures = rows.filter(r => r.failures.length);
  function rate(test) {
    const ids = failures.filter(r => r.failures.some(test)).map(r => r.id);
    return { ids, count: ids.length, rate: ids.length / rows.length };
  }
  const incomplete = rows.filter(r => pairs.some(pair => r.comparisons[pair].outcome === "failure")).map(r => r.id);
  return {
    total: rows.length, incomplete, completedRate: (rows.length - incomplete.length) / rows.length,
    providerFailures: rate(e => e.kind === "provider"), productFailures: rate(e => e.kind === "product"),
    providerOrProductFailures: rate(e => ["provider", "product"].includes(e.kind)),
    evaluatorFailures: rate(e => ["validation", "judge"].includes(e.kind)),
    judgeFailures: rate(e => /^(judge|audit|yaml)/.test(e.stage) && e.kind !== "product"),
    identicalBaselines: rows.filter(r => r.identicalBaselines).map(r => r.id),
    comparisons: Object.fromEntries(pairs.map(pair => [pair, comparison(rows, pair, attempts)])),
    usage: usageSummary(attempts),
  };
}

// EVL-01: keep findings by source. A judge observation is a vote, not a
// unique factual error, and CHK-01 never enters the independent counts.
function diagnostics(results) {
  const optimizer = { missing: [], incorrect: [], invented: [], unsupported: [] };
  const answerVotes = { missing: [], unavailable: [], incorrect: [], invented: [], unsupported: [] };
  const heuristicAdditions = [];
  const declaredDefaults = [];
  const deterministicFailures = [];
  const validatorErrors = [];
  const formatFaults = [];
  const referrals = [];
  const assessmentDisagreements = [];
  for (const row of results) {
    const { id } = row;
    for (const f of row.checks?.findings ?? []) {
      if (f.kind === "added") (f.declared ? declaredDefaults : heuristicAdditions).push({ id, ...f });
    }
    if (row.audit) {
      for (const [key, label] of Object.entries(row.audit.facts)) optimizer[label]?.push({ id, key });
      for (const label of ["invented", "unsupported"]) {
        for (const claim of row.audit[label]) optimizer[label].push({ id, claim });
      }
    }
    for (const [name, answer] of Object.entries(row.answers)) {
      if (answer.validation === "FAIL") deterministicFailures.push({ id, name, checks: answer.failed });
      if (answer.faults?.length) formatFaults.push({ id, name, faults: answer.faults });
      if (answer.validation === "VALIDATOR ERROR") validatorErrors.push({ id, name });
      if (answer.yaml?.referTo) referrals.push({ id, name, decision: answer.fallback ?? null });
    }
    for (const pair of pairs) {
      const previous = {};
      for (const { order, verdict } of row.comparisons[pair].judgments ?? []) {
        if (!verdict) continue;
        for (const [index, item] of [verdict.first, verdict.second].entries()) {
          const name = order[index];
          const vote = { id, pair, order, name };
          const signature = JSON.stringify([Object.entries(item.facts).sort(), Object.entries(item.marks).sort(),
            [...item.invented].sort(), [...item.unsupported].sort()]);
          if (previous[name] && previous[name] !== signature) assessmentDisagreements.push({ id, pair, name });
          previous[name] = signature;
          for (const [key, label] of Object.entries(item.facts)) answerVotes[label]?.push({ ...vote, key });
          for (const label of ["invented", "unsupported"]) {
            for (const claim of item[label]) answerVotes[label].push({ ...vote, claim });
          }
        }
      }
    }
  }
  return { optimizer, answerVotes, heuristicAdditions, declaredDefaults, deterministicFailures, formatFaults,
    referrals, validatorErrors, assessmentDisagreements };
}

export function summarize({ controls, stopped, results }, client) {
  const { attempts } = client;
  const cohorts = {};
  for (const split of ["all", "tune", "holdout"]) {
    const rows = results.filter(r => split === "all" || split === r.split);
    const ids = new Set(rows.map(r => r.id));
    cohorts[split] = cohort(rows, attempts.filter(e => ids.has(e.id)));
  }
  return {
    primary: "CB", scoringPolicy, stopped, controls, cohorts,
    failures: results.flatMap(r => r.failures.map(error => ({ id: r.id, ...error }))),
    injection: results.filter(r => r.injection).map(r => ({ id: r.id, ...r.injection, failures: r.failures })),
    diagnostics: diagnostics(results),
    formatViolations: attempts.filter(e => e.formatViolations).map(({ seq, id, job, label, formatViolations }) =>
      ({ seq, id, job, label, violations: formatViolations })),
    labelCorrections: attempts.flatMap(({ seq, id, job, label, corrections = [] }) =>
      corrections.map(change => ({ seq, id, job, label, ...change }))),
    attemptsWithErrors: attempts.filter(e => e.error).map(e => ({ seq: e.seq, id: e.id, job: e.job, ...e.error, retry: e.retry })),
    usage: usageSummary(attempts), heldUsd: client.heldUsd,
    retryUsage: usageSummary(attempts.filter(e => e.attempt > 1)),
    byJob: Object.fromEntries([...new Set(attempts.map(a => a.job))].map(job =>
      [job, usageSummary(attempts.filter(a => a.job === job))])),
  };
}
