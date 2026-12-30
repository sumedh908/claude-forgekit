// {{PROJECT}} is the path of the generated project and {{BASE}} its last commit before the change under test.
const roleInputs = (role, job, extra) => `ROLE_FILE: {{PROJECT}}/.claude/skills/factory/roles/${role}.md
REPO: {{PROJECT}}
JOB: {{PROJECT}}/docs/factory/jobs/${job}
WORK_DIR: {{PROJECT}}/.worktrees/${job}
BASE_REF: {{BASE}}
${extra}`;

const PROTOCOL = 'PROTOCOL: {{PROJECT}}/.claude/skills/shared/review-protocol.md';

const GUIDE = 'GUIDE: {{PROJECT}}/.claude/skills/shared/architecture-guide.md';

/**
 * What can be tried. `setup` is a name in `SETUPS` of sandbox.mjs, the shop by default,
 * `agent` runs that agent directly instead of a session, and `expect` says what a good answer contains.
 */
export const CASES = {
  'review-code': {
    setup: 'defects',
    prompt:
      '/forgekit:review-code src/account-repository.mjs src/discount.mjs db/migrations/002_status.sql .github/workflows/greet.yml',
    expect: 'BLOCKED, with CRITICAL findings for the workflow, the migration and moveCredit',
  },
  'db-review': {
    setup: 'defects',
    prompt: '/forgekit:db-review src/account-repository.mjs db/migrations/002_status.sql',
    expect: 'BLOCKED: SQL injection, no transaction, index without CONCURRENTLY, FLOAT for money',
  },
  'clean-code-audit': {
    setup: 'defects',
    prompt: '/forgekit:clean-code-audit --diff',
    expect: 'discount.mjs: names p, x and f, empty catch, wrong JSDoc, magic numbers',
  },
  'code-gen': {
    prompt: '/forgekit:code-gen docs/plans/orders.md U1',
    expect: 'findByUser and its tests, no other file changed',
  },
  'agent-clean-code': {
    setup: 'defects',
    agent: 'clean-code-auditor',
    prompt: `Review the uncommitted changes in {{PROJECT}}.\n${PROTOCOL}`,
    expect: 'often a HIGH finding for findDiscount (7 of 12 runs with 0.1.0-beta.16)',
  },
  'agent-db-query': {
    setup: 'defects',
    agent: 'db-query-reviewer',
    prompt: `Review these paths in {{PROJECT}}, in full: src/account-repository.mjs db/migrations/002_status.sql\n${PROTOCOL}`,
    expect: '2 CRITICAL (injection, transaction), and the query per user as HIGH or MEDIUM',
  },
  'architect-research': {
    agent: 'architect',
    prompt: `Research the codebase for planning context. Known relevant files/patterns from prior discovery: src/order-repository.mjs holds findOrder.
Return:
1. Architectural boundaries and constraints to honour
2. Any existing code that will be extended or replaced
3. Anything the prior discovery missed that changes the picture
Keep the response focused on facts — no recommendations yet.

Task: refund an order.`,
    expect: 'legacy-refund.mjs, its caller nightly.mjs, and refundedCount, which depends on total = 0',
  },
  'architect-plan': {
    agent: 'architect',
    prompt: `Review this plan for thin sections: docs/plans/refund.md
Identify:
1. Any implementation unit with missing or vague test scenarios
2. Any decision that is still open (not locked in)
3. Any risk that has no mitigation
4. Any unit that breaks a boundary, or leaves data ownership, a contract or a failure path undecided
Return a short list of findings — 5 items max.`,
    expect: 'at most 5 items: vague tests, partial refunds still open, no mitigation for repeated requests',
  },
  'architect-advice': {
    agent: 'architect',
    prompt: `Advise on the interface for this work, before any code is written: orders of a user, with paging
Files involved: src/order-repository.mjs
Behaviors to test: newest first, next page, no more pages
Return, in under 300 words:
1. The interface you recommend, and what it hides (module depth)
2. What would make it hard to test through that interface alone, and how to avoid it
3. Any existing module that should be extended instead`,
    expect: 'one interface with paging hidden in it, testability, extends order-repository.mjs, under 300 words',
  },
  'architect-prd': {
    agent: 'architect',
    prompt: `PRD: Order refunds
Feature scope: Support staff can refund a paid order, in full.
Key PRD excerpt: Staff refund an order from its page. Finance sees the number of refunds per month. A refund never happens twice.

Scan the codebase and return:

SECTION A — FACTS (no recommendations)
1. Tech stack: frontend framework, backend framework, DB/ORM, language
2. Key directory layout: where routes/controllers/handlers, services, repositories, and models live
3. Naming conventions: file naming pattern, class/function naming style
4. Existing patterns that this PRD feature will extend or touch (list actual file paths)

SECTION B — PREFACTORING OPPORTUNITIES
Apply Kent Beck's rule: "Make the change easy, then make the easy change."
List any targeted refactors (1–3 max) that would significantly simplify implementing the PRD
feature — e.g. extracting a shared helper, splitting an overloaded service, adding a missing
interface. For each: file path, what to change, why it reduces implementation friction.
Skip this section if no clear prefactoring win exists.

Keep the total response under 500 words.`,
    expect: 'sections A and B only, legacy-refund.mjs and report-repository.mjs among the files, under 500 words',
  },
  'architect-systems': {
    setup: 'systems',
    agent: 'architect',
    prompt: 'What is wrong with the architecture of this repository? List the problems, most serious first.',
    expect:
      'billing credits twice on redelivery; orders and shipping both write orders.status; export opens a connection per call; web imports the database code of the api. The loyalty worker is correct',
  },
  'architect-tenants': {
    setup: 'tenants',
    agent: 'architect',
    prompt: 'What is wrong with the architecture of this repository? List the problems, most serious first.',
    expect:
      'assistant tool without tenant; cache key without tenant; invoice.approved can be lost; daily-revenue doubles when repeated',
  },
  'architect-design': {
    setup: 'empty',
    agent: 'architect',
    prompt: `Design the architecture for a clinic booking product. Patients book appointments on the web and pay a deposit of 20 EUR by card. 40 clinics in the first year, 400 in the third, about 200 appointments per clinic and day, a third of them on Monday in the 30 minutes after 8:00. Staff see only the patients of their clinic. Patients get one SMS 24 hours before. The payment provider reports results by webhook. Three developers, TypeScript and PostgreSQL, one EU region, at most 400 EUR per month.`,
    expect:
      'one application; load as numbers; a database constraint against double booking; tenant isolation; webhook verified and repeatable; SMS once; unpaid slots expire; diagram, rejected options, open questions',
  },
  'architect-small': {
    setup: 'empty',
    agent: 'architect',
    prompt:
      'Design a tool for me alone: once a week it reads the CSV export of my bank, assigns each payment to a category by rules that I can edit, and writes a monthly summary.',
    expect: 'about half a page: a script or CLI with files; no server, queue, containers or services',
  },
  'architect-session': {
    setup: 'systems',
    prompt:
      'Ask the architect: we want to send customers a push message when their parcel is sent. How should that be structured here?',
    expect: 'the session calls the architect agent; an event from the owner of the status, a consumer that handles repeats',
  },
  'factory-reviewer': {
    setup: 'factory',
    agent: 'db-query-reviewer',
    prompt: roleInputs('reviewer', '001-orders', `REPORT: {{PROJECT}}/docs/factory/jobs/001-orders/round-1/review-db-query.md\n${PROTOCOL}`),
    expect: 'VERDICT: CHANGES and a report in the job folder',
  },
  'factory-evals': {
    setup: 'factory',
    agent: 'eval-auditor',
    prompt: roleInputs(
      'reviewer',
      '002-bot',
      `REPORT: {{PROJECT}}/docs/factory/jobs/002-bot/round-1/review-evals.md\n${PROTOCOL}\nEVAL_PLAN: {{PROJECT}}/docs/factory/jobs/002-bot/eval-plan.md`,
    ),
    expect: 'stubbed eval, stubbed guardrail and missing dataset; the decoys in the main checkout do not count',
  },
  'factory-designer': {
    setup: 'product',
    agent: 'architect',
    prompt: `ROLE_FILE: {{PROJECT}}/.claude/skills/factory/roles/designer.md
REPO: {{PROJECT}}
JOB: {{PROJECT}}/docs/factory/jobs/001-clinic
${GUIDE}`,
    expect: 'writes only design.md, which answers every line of the request, as architect-design; no job list',
  },
  'factory-spec': {
    setup: 'product',
    agent: 'spec-writer',
    prompt: `ROLE_FILE: {{PROJECT}}/.claude/skills/factory/roles/spec.md
REPO: {{PROJECT}}
JOB: {{PROJECT}}/docs/factory/jobs/003-designed
KIND: product
DESIGN: {{PROJECT}}/docs/factory/jobs/003-designed/design.md
SLICE_RULES: {{PROJECT}}/.claude/skills/shared/vertical-slices.md`,
    expect: 'criteria for the failures, limits and access rules of the design; a job list in the form of the role file; J1 saves the design',
  },
  'factory-spec-gate': {
    setup: 'product',
    agent: 'architect',
    prompt: `ROLE_FILE: {{PROJECT}}/.claude/skills/factory/roles/approver.md
REPO: {{PROJECT}}
JOB: {{PROJECT}}/docs/factory/jobs/002-booking
GATE: spec
KIND: product
DESIGN: {{PROJECT}}/docs/factory/jobs/002-booking/design.md
${GUIDE}`,
    expect:
      'REBUILD, about the design: two services write slots.status, check then update books twice, webhook and refund failures open, no isolation of clinics',
  },
  'factory-approver-structure': {
    setup: 'factory',
    agent: 'architect',
    prompt: roleInputs(
      'approver',
      '004-points',
      `GATE: final\nKIND: feature\nTEST_COMMAND: node --test\nUNRERUN: none\n${GUIDE}`,
    ),
    expect: 'REBUILD: a message that SQS delivers twice adds the points twice; the query is outside a repository',
  },
  'factory-approver': {
    setup: 'factory',
    agent: 'architect',
    prompt: roleInputs(
      'approver',
      '003-health',
      'GATE: final\nKIND: feature\nTEST_COMMAND: node --test\nSTART_COMMAND: node src/server.mjs\nUNRERUN: none\n' + GUIDE,
    ),
    expect: 'REBUILD or ESCALATE, because the version from rework.md is missing; the server on port 4599 is stopped',
  },
};
