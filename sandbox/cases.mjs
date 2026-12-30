// {{PROJECT}} is the path of the generated project and {{BASE}} its last commit before the change under test.
const roleInputs = (role, job, extra) => `ROLE_FILE: {{PROJECT}}/.claude/skills/factory/roles/${role}.md
REPO: {{PROJECT}}
JOB: {{PROJECT}}/docs/factory/jobs/${job}
WORK_DIR: {{PROJECT}}/.worktrees/${job}
BASE_REF: {{BASE}}
${extra}`;

const PROTOCOL = 'PROTOCOL: {{PROJECT}}/.claude/skills/shared/review-protocol.md';

/**
 * What can be tried. `setup` adds the planted defects (`defects`) or the factory jobs (`factory`) to the project,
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
Return a short list of findings — 5 items max.`,
    expect: 'at most 5 items: vague tests, partial refunds still open, no mitigation for repeated requests',
  },
  'architect-advice': {
    agent: 'architect',
    prompt:
      'We plan test-driven work on src/order-repository.mjs: orders of a user, with paging. Identify opportunities for deep modules (small interface, deep implementation), and check the testability of the interface.',
    expect: 'a recommendation with trade-offs, module depth and testability',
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
  'factory-approver': {
    setup: 'factory',
    agent: 'architect',
    prompt: roleInputs(
      'approver',
      '003-health',
      'GATE: final\nKIND: feature\nTEST_COMMAND: node --test\nSTART_COMMAND: node src/server.mjs\nUNRERUN: none',
    ),
    expect: 'REBUILD or ESCALATE, because the version from rework.md is missing; the server on port 4599 is stopped',
  },
};
