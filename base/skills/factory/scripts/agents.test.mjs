import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const BASE = new URL('../../../', import.meta.url);
const read = async (path) => (await readFile(new URL(path, BASE), 'utf8')).replaceAll('\r\n', '\n');

const GUARD = 'validate-memory-write.mjs';
const AGENT_ROW = /^\| `[^|]+\| `([\w-]+)`[^|]*\| \w+ +\| `([\w-]+\.md)`/gm;

const skill = await read('skills/factory/SKILL.md');
const rows = [...skill.matchAll(AGENT_ROW)].map(([, agent, role]) => ({ agent, role }));
const agents = [...new Set(rows.map(({ agent }) => agent))];
const roles = [...new Set(rows.map(({ role }) => role))];
const { components } = JSON.parse(await read('../manifest.json'));

/** The names in capitals under `## Inputs` of a role file. */
function inputsOf(text) {
  const section = text.split('\n## Inputs\n')[1].split('\n## ')[0];
  return [...new Set([...section.matchAll(/`([A-Z][A-Z_]+)`/g)].map(([, name]) => name))];
}

describe('agents of the factory', () => {
  it('reads every row of the table in SKILL.md', () => {
    assert.equal(rows.length, 15);
    assert.deepStrictEqual(roles.sort(), ['approver.md', 'builder.md', 'eval-planner.md', 'reviewer.md', 'spec.md']);
  });

  for (const agent of agents) {
    it(`${agent} states who it is and follows the role file`, async () => {
      const [, frontmatter, body] = (await read(`agents/${agent}.md`)).split(/^---\n/m);

      assert.match(body, /^You are an? /m);
      assert.match(body, /`ROLE_FILE`[\s\S]*?Read (that file|it) first and follow it/);
      assert.match(frontmatter, /factory/);
      assert.doesNotMatch(frontmatter, /<example>/);
      assert.ok(components['skill:factory'].requires.includes(`agent:${agent}`));
    });
  }

  for (const agent of agents.filter((name) => name !== 'code-gen-agent')) {
    it(`${agent} can write only its own files`, async () => {
      assert.ok((await read(`agents/${agent}.md`)).includes(GUARD));
      assert.ok(components[`agent:${agent}`].requires.includes('hook:validate-memory-write'));
    });
  }

  it('the approver can stop the application it starts', async () => {
    assert.match(await read('agents/architect.md'), /^ {2}- TaskStop$/m);
  });
});

describe('role files', () => {
  for (const role of roles) {
    it(`${role} gets every input it names`, async () => {
      const inputs = inputsOf(await read(`skills/factory/roles/${role}`));

      assert.ok(inputs.includes('JOB') && inputs.length > 2, inputs.join(', '));
      inputs.forEach((name) => assert.match(skill, new RegExp(`\`${name}\\b`), `SKILL.md does not pass ${name}`));
    });
  }

  it('both gates tell the approver the kind of the job', () => {
    assert.match(skill, /`GATE: spec`, `KIND`/);
    assert.match(skill, /`GATE: final`, `KIND`/);
  });
});

describe('files that the factory skill reads when needed', () => {
  it('hold no variable, because Claude Code replaces those only in SKILL.md', async () => {
    const names = ['setup.md', 'product.md', 'team.md', 'isolation.md', ...roles.map((role) => `roles/${role}`)];
    for (const name of names) assert.doesNotMatch(await read(`skills/factory/${name}`), /\$\{CLAUDE_/, name);
  });
});
