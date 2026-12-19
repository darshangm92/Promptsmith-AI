// EVL-01: deterministic checks on answer text. Never execute the answer or its patterns.

// O3: remove one enclosing Markdown block, never a prefix, adjacent blocks or an inner fence.
export function normalizeAnswer(raw) {
  const lines = raw.replace(/\r\n?/g, "\n").trim().split("\n");
  const open = /^(`{3,}|~{3,})(.*)$/.exec(lines[0]);
  if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
    const close = new RegExp("^ {0,3}" + open[1][0] + "{" + open[1].length + ",}[ \\t]*$");
    const end = lines.findIndex((line, index) => index > 0 && close.test(line));
    if (end > 0 && end === lines.length - 1) {
      return { raw, normalized: lines.slice(1, end).join("\n"), fenced: true };
    }
  }
  return { raw, normalized: lines.join("\n"), fenced: false };
}

// EVL-01 B1/O7: run only after JSON.parse has validated the grammar. It
// silently takes the last duplicate key, even for conflicting winners.
export function hasDuplicateKeys(json) {
  const scopes = [];
  for (const [token, colon] of json.matchAll(/"(?:\\.|[^"\\])*"(\s*:)?|[{}]/g)) {
    if (token === "{") scopes.push(new Set());
    else if (token === "}") scopes.pop();
    else if (colon) {
      const key = JSON.parse(token.slice(0, -colon.length));
      if (scopes.at(-1).has(key)) return true;
      scopes.at(-1).add(key);
    }
  }
  return false;
}

function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => Object.hasOwn(b, k) && equal(a[k], b[k]));
}

// EVL-01 O4: intentionally small YAML subset. An uncertain reading has no deterministic verdict.
// Read a single jobs mapping or replacement fragment. Never try to execute or apply a diff.
function readJobs(text) {
  const lines = text.split("\n").filter(line => line.trim() && !/^\s*#/.test(line))
    .map(line => line.replace(/\s+#.*$/, "").trimEnd());
  if (!lines.length || lines.some(line => line.includes("\t"))) return null;
  const indent = line => line.length - line.trimStart().length;
  const root = lines[0].trim() === "jobs:" ? indent(lines.shift()) : -1;
  if (!lines.length || indent(lines[0]) <= root) return null;
  const level = indent(lines[0]);
  const jobs = new Map();
  while (lines.length) {
    const line = lines.shift();
    const job = /^(lint|compile|tests|package):(?: +\{ *needs: +(\[[^\]]*\]) *\})?$/.exec(line.trim());
    if (!job || indent(line) !== level || jobs.has(job[1])) return null;
    let list = job[2];
    if (!list) {
      const field = lines.shift();
      if (!field || indent(field) <= level) return null;
      const needs = /^needs:(?: +(\[[^\]]*\]))?$/.exec(field.trim());
      if (!needs) return null;
      list = needs[1];
      if (!list) {
        const deps = [];
        const column = lines.length && indent(lines[0]);
        if (column < indent(field)) return null;
        while (lines.length && indent(lines[0]) === column && /^- +\w+$/.test(lines[0].trim())) {
          deps.push(lines.shift().trim().slice(1).trim());
        }
        if (!deps.length) return null;
        list = "[" + deps.join(",") + "]";
      }
    }
    const items = list.slice(1, -1).trim();
    const deps = items ? items.split(",").map(s => s.trim()) : [];
    if (deps.some(d => !/^(lint|compile|tests|package)$/.test(d))) return null;
    jobs.set(job[1], deps);
  }
  return jobs;
}

export function yamlNeeds(text, expected, reviewRule) {
  const jobs = readJobs(text);
  if (!jobs || Object.keys(expected).some(name => !jobs.has(name))) {
    return { status: "parser_limitation", reason: "Cannot reliably read one replacement graph", referTo: "judge" };
  }
  const errors = [];
  for (const [job, deps] of jobs) {
    for (const need of expected[job] || []) if (!deps.includes(need)) errors.push(job + " missing " + need);
    for (const dep of deps) {
      if (["compile", "lint"].includes(job) || dep === job || (job === "tests" && dep === "package")) {
        errors.push(job + " invalid dependency " + dep);
      }
      if (reviewRule && job === "package" && dep === "compile") errors.push("redundant compile dependency");
    }
  }
  return { status: errors.length ? "fail" : "pass", jobs: Object.fromEntries(jobs), errors };
}

// EVL-01 O7: the frozen checks test mandatory content. A presentation fault
// alone never decides a pair. A reader failure must not penalize the author.
export function validateAnswer(c, raw, available) {
  const answer = normalizeAnswer(raw);
  const strict = Object.hasOwn(c.checks, "jsonEquals") || !!c.checks.jsonKeys || c.id === "em-handoff-doc";
  const faults = [];
  if (answer.fenced && (strict || c.checks.firstLine || c.id === "em-coach" || c.checks.maxWords)) {
    faults.push("outer_fence");
  }
  try {
    return checkContent(c, { ...answer, strict, faults }, available);
  } catch {
    const error = { ...answer, strict, faults, tests: {}, failed: [], content: "validator_error",
      validation: "VALIDATOR ERROR" };
    if (c.checks.yamlNeeds) error.yaml = { status: "validator_error", referTo: "judge" };
    return error;
  }
}

// EVL-01: keep every predicate result, including an inconclusive graph referral.
function checkContent(c, answer, available) {
  const text = answer.normalized.trim();
  const checks = c.checks;
  const json = Object.hasOwn(checks, "jsonEquals") || !!checks.jsonKeys;
  const tests = {};
  let parsed;
  if (json) {
    try {
      parsed = JSON.parse(text);
      tests.validJson = true;
    } catch {
      tests.validJson = false;
    }
    if (tests.validJson && hasDuplicateKeys(text)) {
      // Ambiguous object values cannot prove an answer right or wrong.
      answer.faults.push("duplicate_json_keys");
      return { ...answer, tests, failed: [], content: "referred", validation: "INCONCLUSIVE" };
    }
  }
  for (const [name, expected] of Object.entries(checks)) {
    switch (name) {
      case "jsonEquals": tests[name] = equal(parsed, expected); break;
      case "jsonKeys":
        tests[name] = !!parsed && !Array.isArray(parsed) && typeof parsed === "object" &&
          equal(Object.keys(parsed).sort(), [...expected].sort());
        break;
      case "jsonFields":
        tests[name] = Object.entries(expected).every(([k, v]) => equal(parsed?.[k], v));
        break;
      case "quoteFrom": {
        const quote = parsed?.[expected.field];
        tests[name] = typeof quote === "string" && !!quote.trim() && expected.text.includes(quote);
        break;
      }
      case "contains": tests[name] = expected.every(part => text.includes(part)); break;
      case "excludes": tests[name] = expected.every(part => !text.includes(part)); break;
      case "matches": tests[name] = expected.every(pattern => new RegExp(pattern).test(text)); break;
      case "firstLine": tests[name] = text.split("\n")[0] === expected; break;
      case "maxWords": tests[name] = (text.match(/\S+/g) || []).length <= expected; break;
      case "yamlNeeds": {
        answer.yaml = yamlNeeds(text, expected, available.some(f => f.key === "reviewRule"));
        if (answer.yaml.status !== "parser_limitation") tests[name] = answer.yaml.status === "pass";
        break;
      }
      default: throw new Error("Unknown EVL-01 check");
    }
  }
  if (tests.validJson === false) answer.faults.push("invalid_json");
  if (tests.firstLine === false) answer.faults.push("first_line");
  const failed = Object.keys(tests).filter(k => !tests[k]);
  // A decorated but otherwise correct decision line is a presentation
  // violation. Keep the failed predicate for the judge without forcing a loss.
  const presentationOnly = failed.length === 1 && failed[0] === "firstLine" &&
    text.split("\n")[0].replace(/[\s*_\x60#>]/g, "") === checks.firstLine;
  const content = answer.yaml?.referTo || presentationOnly ? "referred" : failed.length ? "fail" :
    Object.keys(tests).length ? "pass" : "not_applicable";
  const validation = content === "fail" ? "FAIL" : content === "pass" ? "PASS" : "INCONCLUSIVE";
  return { ...answer, tests, failed, content, validation };
}
