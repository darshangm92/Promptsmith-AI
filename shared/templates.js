// Quick-start templates shown on the Forge tab, grouped by role. Clicking one fills the rough
// prompt box. Text in [brackets] is meant to be typed over; the first bracket is selected for you.

export const TEMPLATE_ROLES = Object.freeze([
  { id: "dev", label: "Developer", title: "Software Development Engineer: build, debug, review, ship" },
  { id: "sdet", label: "SDET", title: "Software Development Engineer in Test: plan, automate, stabilise" },
  { id: "manager", label: "Manager", title: "Engineering manager / Scrum master: plan, track, report" },
]);

export const DEFAULT_TEMPLATE_ROLE = "dev";

const AGENT = "Coding agent (GitHub Copilot, Cursor, Claude Code)";

export const TEMPLATES = Object.freeze([
  // ---------- Developer ----------
  { id: "story-tasks", role: "dev", emoji: "🧩", title: "Story to tasks", type: "Complex-agentic", target: "",
    text: "Break this user story into development tasks for sprint planning. For each task give a description, the components touched, dependencies and a story-point estimate. Flag unknowns and risks to raise at refinement.\n\n[paste user story and acceptance criteria]" },
  { id: "tech-design", role: "dev", emoji: "🧱", title: "Tech design", type: "Complex-agentic", target: "",
    text: "Write a lightweight technical design for [feature] in our [stack]. Cover the approach, API and data model changes, 2 alternatives considered, risks, and a rollout plan behind a feature flag." },
  { id: "agent", role: "dev", emoji: "🤖", title: "Agent task", type: "Complex-agentic", target: AGENT,
    text: "Implement [feature] in [repo / folder]. Follow the existing patterns, add tests, and run [test command] before finishing. Done means: [acceptance criteria]." },
  { id: "debug", role: "dev", emoji: "🐞", title: "Debug an error", type: "Technical", target: "",
    text: "Help me fix this error. I'm using [language / framework / version] and it happens when [what you were doing].\n\n[paste error and stack trace]" },
  { id: "review", role: "dev", emoji: "🔍", title: "Code review", type: "Technical", target: "",
    text: "Review this [language] code like a senior engineer: bugs, security, performance and readability. Prioritise the findings.\n\n[paste code or diff]" },
  { id: "unit-tests", role: "dev", emoji: "🧪", title: "Unit tests", type: "Technical", target: "",
    text: "Write unit tests for this function using [Jest / JUnit / pytest]. Cover happy path, edge cases and errors.\n\n[paste code]" },
  { id: "refactor", role: "dev", emoji: "♻️", title: "Refactor", type: "Technical", target: "",
    text: "Refactor this [language] code to pay down tech debt: cleaner, easier to test, no change in behaviour. Explain each change in one line.\n\n[paste code]" },
  { id: "sql", role: "dev", emoji: "🗄️", title: "SQL query", type: "Technical", target: "",
    text: "Write a [PostgreSQL / MySQL / SOQL] query that [goal]. Tables and columns: [schema]." },
  { id: "pr", role: "dev", emoji: "📝", title: "PR description", type: "Content-generation", target: "",
    text: "Write a pull request description for these changes for my reviewers: what and why, how it was tested, risks, and the linked ticket [ticket id].\n\n[paste diff or summary]" },
  { id: "root-cause", role: "dev", emoji: "🚑", title: "Root cause", type: "Technical", target: "",
    text: "Help me find the root cause of this production issue and write a blameless RCA: timeline, root cause (5 whys), impact, fix, and actions to stop it recurring.\n\n[paste logs, alerts and timeline]" },

  // ---------- SDET ----------
  { id: "test-plan", role: "sdet", emoji: "📋", title: "Test plan", type: "Complex-agentic", target: "",
    text: "Create a sprint test plan for [feature or user story]. Include functional, negative, boundary and integration scenarios, what to automate vs test manually, and priorities.\n\n[paste user story / acceptance criteria]" },
  { id: "bdd", role: "sdet", emoji: "🥒", title: "BDD scenarios", type: "Technical", target: "",
    text: "Turn this user story into Gherkin (Given / When / Then) scenarios, including negative and edge cases. List any ambiguous acceptance criteria as questions for the product owner.\n\n[paste user story]" },
  { id: "playwright", role: "sdet", emoji: "🎭", title: "Playwright test", type: "Technical", target: "",
    text: "Write a Playwright TypeScript test for [user flow, e.g. login then create an opportunity] on [app or URL]. Use the page object model and web-first assertions." },
  { id: "api-tests", role: "sdet", emoji: "🔌", title: "API tests", type: "Technical", target: "",
    text: "Write API tests for [endpoint, e.g. POST /orders] using [Playwright request / RestAssured / pytest]. Cover status codes, schema validation, auth, boundary values and error responses.\n\n[paste OpenAPI spec or sample request and response]" },
  { id: "flaky", role: "sdet", emoji: "🧯", title: "Fix flaky test", type: "Technical", target: "",
    text: "This automated test is flaky. Find the likely causes (timing and waits, test data, shared state, environment) and rewrite it to be deterministic. Framework: [Playwright / Selenium / Cypress].\n\n[paste test code and failure logs]" },
  { id: "test-data", role: "sdet", emoji: "🎲", title: "Test data", type: "Technical", target: "",
    text: "Generate test data for [entity or form] as [JSON / CSV / SQL inserts]: valid, boundary, invalid and edge-case records (unicode, empty, max length, nulls). Fields and rules: [schema]." },
  { id: "regression", role: "sdet", emoji: "🎯", title: "Regression set", type: "Complex-agentic", target: "",
    text: "Pick a risk-based regression suite for this release: what to retest, what to automate, what to skip and why. Rank by risk.\n\n[paste release notes, changed modules or PR list]" },
  { id: "bug-report", role: "sdet", emoji: "🐛", title: "Bug report", type: "Content-generation", target: "",
    text: "Turn these notes into a clear bug report with steps to reproduce, expected vs actual, severity, priority and environment.\n\n[paste notes, environment, build]" },
  { id: "ci", role: "sdet", emoji: "⚙️", title: "CI test run", type: "Technical", target: "",
    text: "Write a GitHub Actions workflow that runs my [Playwright / Jest / pytest] tests on every pull request: install, cache dependencies, run in parallel shards, retry once, and upload the report and traces as artifacts." },
  { id: "load-test", role: "sdet", emoji: "📈", title: "Load test", type: "Technical", target: "",
    text: "Write a [k6 / JMeter / Locust] load test for [endpoint or user journey]. Target: [users / requests per second] with ramp-up, think time and thresholds for p95 latency and error rate. Explain how to read the results." },

  // ---------- Manager ----------
  { id: "sprint-plan", role: "manager", emoji: "📅", title: "Sprint plan", type: "Complex-agentic", target: "",
    text: "Help me plan the next sprint. Team capacity: [people, days off, average velocity]. Propose a sprint goal, what fits, what does not, and the risks.\n\n[paste candidate backlog items with estimates]" },
  { id: "user-stories", role: "manager", emoji: "✍️", title: "User stories", type: "Content-generation", target: "",
    text: "Write INVEST-sized user stories for [feature or epic] in \"As a / I want / So that\" form, each with Given / When / Then acceptance criteria and open questions." },
  { id: "rank-backlog", role: "manager", emoji: "⚖️", title: "Rank backlog", type: "Complex-agentic", target: "",
    text: "Prioritise this backlog using [RICE / WSJF / MoSCoW]. Show the score for each item, the top 5 with reasons, and what to cut.\n\n[paste backlog items]" },
  { id: "status", role: "manager", emoji: "📊", title: "Status report", type: "Content-generation", target: "",
    text: "Write a weekly status report for [audience, e.g. leadership]: RAG status, progress against plan, key risks and blockers, decisions needed, and next steps. Keep it to one page.\n\n[paste sprint board summary or notes]" },
  { id: "metrics", role: "manager", emoji: "📉", title: "Sprint metrics", type: "Technical", target: "",
    text: "Analyse these delivery metrics over the last [N] sprints: velocity, carry-over, cycle time and escaped defects. Explain the trends, likely causes and 3 improvement actions.\n\n[paste data]" },
  { id: "retro", role: "manager", emoji: "🔄", title: "Retrospective", type: "Content-generation", target: "",
    text: "Summarise this sprint retrospective: group the notes into went well / did not / try next, find root causes, and propose 3 SMART action items with owners.\n\n[paste retro notes]" },
  { id: "go-no-go", role: "manager", emoji: "🚦", title: "Go / no-go", type: "Complex-agentic", target: "",
    text: "Prepare a go / no-go summary for release [version]: test results, open defects by severity, known risks, rollback plan, and a clear recommendation.\n\n[paste test summary and open bug list]" },
  { id: "raid", role: "manager", emoji: "⚠️", title: "RAID log", type: "Complex-agentic", target: "",
    text: "Build a RAID log (risks, assumptions, issues, dependencies) for [project]. For each risk give likelihood, impact, owner and mitigation.\n\n[paste project context]" },
  { id: "one-on-one", role: "manager", emoji: "💬", title: "1:1 prep", type: "Content-generation", target: "",
    text: "Help me prepare a 1:1 with [team member's role]: talking points, open questions to ask, and constructive feedback using SBI (situation, behaviour, impact) on [topic]." },
  { id: "exec-email", role: "manager", emoji: "📣", title: "Exec email", type: "Content-generation", target: "",
    text: "Explain [technical issue or decision] to non-technical stakeholders in a short email: what happened, business impact, what we are doing, and what we need from them." },
]);

/** Templates for one role, in display order. Unknown roles fall back to the default role. */
export function templatesFor(role) {
  const id = TEMPLATE_ROLES.some((r) => r.id === role) ? role : DEFAULT_TEMPLATE_ROLE;
  return TEMPLATES.filter((t) => t.role === id);
}

/** Start and end of the first [bracket] in a template, so the panel can select it. */
export function firstBracket(text) {
  const start = text.indexOf("[");
  if (start < 0) return null;
  const end = text.indexOf("]", start);
  return end < 0 ? null : { start, end: end + 1 };
}
