import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('./validate-memory-write.mjs', import.meta.url));
const PROJECT = join(tmpdir(), 'forgekit guard project');
const JOB = 'docs/factory/jobs/003-rate-limiting';
const ALLOWED = 0;
const BLOCKED = 2;

function runGuard(filePath, agentType, { projectDir = PROJECT, input } = {}) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: projectDir };
  if (projectDir === null) delete env.CLAUDE_PROJECT_DIR;
  const payload = { agent_type: agentType, tool_input: { file_path: filePath } };
  return spawnSync(process.execPath, [HOOK], { input: input ?? JSON.stringify(payload), env, encoding: 'utf8' });
}

const inProject = (path) => join(PROJECT, path);

describe('validate-memory-write', () => {
  const cases = [
    ['a reviewer writes its report', 'db-schema-reviewer', `${JOB}/round-1/review-db-schema.md`, ALLOWED],
    ['a plugin reviewer writes its report', 'kit:security-code-reviewer', `${JOB}/round-2/review-security.md`, ALLOWED],
    ['the spec writer writes the spec', 'spec-writer', `${JOB}/spec.md`, ALLOWED],
    ['the spec writer writes a decision', 'spec-writer', `${JOB}/spec-decision.md`, BLOCKED],
    ['the architect writes the spec', 'architect', `${JOB}/spec.md`, BLOCKED],
    ['the architect writes the spec decision', 'architect', `${JOB}/spec-decision.md`, ALLOWED],
    ['the architect writes the final decision', 'architect', `${JOB}/decision.md`, ALLOWED],
    ['the architect writes the design of a job', 'architect', `${JOB}/design.md`, ALLOWED],
    ['the architect writes a design of the project', 'architect', 'docs/architecture/orders.md', ALLOWED],
    ['the architect writes code next to a design', 'architect', 'docs/architecture/orders.mjs', BLOCKED],
    ['a design path climbs out', 'architect', 'docs/architecture/../../src/a.md', BLOCKED],
    ['the spec writer writes the design', 'spec-writer', `${JOB}/design.md`, BLOCKED],
    ['another agent writes a design of the project', 'spec-writer', 'docs/architecture/orders.md', BLOCKED],
    ['an agent writes its memory', 'architect', '.claude/agent-memory/architect/a.md', ALLOWED],
    ['a reviewer writes a decision', 'performance-reviewer', `${JOB}/decision.md`, BLOCKED],
    ['the architect writes a review', 'architect', `${JOB}/round-1/review-security.md`, BLOCKED],
    ['an agent writes the job status', 'architect', `${JOB}/status.md`, BLOCKED],
    ['an agent writes the board', 'code-quality-reviewer', 'docs/factory/board.json', BLOCKED],
    ['a report path climbs out', 'code-quality-reviewer', `${JOB}/round-1/../../../../../src/review-a.md`, BLOCKED],
    ['a report goes below the round folder', 'code-quality-reviewer', `${JOB}/round-1/x/review-code.md`, BLOCKED],
    ['a report goes into a worktree', 'code-quality-reviewer', `.worktrees/003-x/${JOB}/round-1/review-code.md`, BLOCKED],
    ['the eval planner writes the plan of a job', 'eval-planner', `${JOB}/eval-plan.md`, ALLOWED],
    ['the eval planner writes the plan of the project', 'eval-planner', 'docs/evals/EVAL-PLAN.md', ALLOWED],
    ['the eval planner writes the spec', 'eval-planner', `${JOB}/spec.md`, BLOCKED],
    ['the eval auditor writes its report', 'eval-auditor', `${JOB}/round-1/review-evals.md`, ALLOWED],
    ['the eval auditor writes its audit', 'eval-auditor', 'docs/evals/EVAL-REVIEW.md', ALLOWED],
    ['the eval auditor writes the plan of a job', 'eval-auditor', `${JOB}/eval-plan.md`, BLOCKED],
    ['the eval auditor writes a dataset', 'eval-auditor', 'docs/evals/data.jsonl', BLOCKED],
    ['another reviewer writes about evals', 'code-quality-reviewer', 'docs/evals/EVAL-REVIEW.md', BLOCKED],
    ['an agent writes source code', 'code-quality-reviewer', 'src/index.mjs', BLOCKED],
  ];

  for (const [name, agent, path, expected] of cases) {
    it(`${expected === ALLOWED ? 'allows' : 'blocks'} when ${name}`, () => {
      assert.equal(runGuard(inProject(path), agent).status, expected);
    });
  }

  it('blocks a report outside the project root', () => {
    const outside = join(tmpdir(), 'other project', JOB, 'round-1/review-code.md');

    assert.equal(runGuard(outside, 'code-quality-reviewer').status, BLOCKED);
  });

  it('blocks memory outside the project root and names the root', () => {
    const outside = join(tmpdir(), 'other project', '.claude/agent-memory/architect/a.md');

    const { status, stderr } = runGuard(outside, 'architect');

    assert.equal(status, BLOCKED);
    assert.match(stderr, /must resolve under the project root/);
  });

  it('blocks a relative path that climbs out', () => {
    assert.equal(runGuard('../.claude/agent-memory/a.md', 'architect').status, BLOCKED);
  });

  it('blocks job files when the project root is unknown', () => {
    const result = runGuard(inProject(`${JOB}/spec.md`), 'spec-writer', { projectDir: null });

    assert.equal(result.status, BLOCKED);
  });

  it('allows input it cannot parse', () => {
    assert.equal(runGuard('', '', { input: 'not json' }).status, ALLOWED);
  });
});
