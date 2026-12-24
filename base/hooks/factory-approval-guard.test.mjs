import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('./factory-approval-guard.mjs', import.meta.url));
const F = 'node "C:/my projects/app/.claude/skills/factory/scripts/factory.mjs"';

function decide(input) {
  const { status, stdout } = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8' });
  assert.equal(status, 0);
  return stdout ? JSON.parse(stdout).hookSpecificOutput.permissionDecision : null;
}
const onCommand = (command) => decide(JSON.stringify({ tool_input: { command } }));
const onFile = (path) => decide(JSON.stringify({ tool_input: { file_path: path } }));

describe('factory-approval-guard', () => {
  const asked = [
    ['approve', `${F} approve 001-a --note 'fine by me' --session s1`],
    ['approve after its options', `${F} --session s1 approve 001-a`],
    ['approve in quotes', `${F} "approve" 001-a --session s1`],
    ['approve after another command', `${F} list; ${F} approve 001-a --session s1`],
    ['configure', `${F} configure --test 'npm test' --session s1`],
    ['a command in a variable', `X=approve; ${F} $X 001-a`],
  ];
  for (const [name, command] of asked) {
    it(`asks the person about ${name}`, () => assert.equal(onCommand(command), 'ask'));
  }

  const passed = [
    ['done', `${F} done 001-a --step approval --session s1`],
    ['a note that says approve', `${F} fail 001-a --note 'could not approve or configure it' --session s1`],
    ['a job named after approving', `${F} claim 002-approve-orders --session s1`],
    ['another program', 'gh pr review --approve'],
  ];
  for (const [name, command] of passed) {
    it(`does not ask about ${name}`, () => assert.equal(onCommand(command), null));
  }

  it('asks before the settings or the board are edited by hand', () => {
    assert.equal(onFile('C:\\app\\docs\\factory\\project.json'), 'ask');
    assert.equal(onFile('/app/docs/factory/board.json'), 'ask');
  });

  it('does not ask about job files or unreadable input', () => {
    assert.equal(onFile('/app/docs/factory/jobs/001-a/decision.md'), null);
    assert.equal(decide('not json'), null);
  });
});
