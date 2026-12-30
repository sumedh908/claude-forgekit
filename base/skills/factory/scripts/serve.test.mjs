import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDashboardServer, findDashboard, listen, stopDashboard } from './serve.mjs';
import { STEPS } from './lib/steps.mjs';

let folder;
let server;
let port;

/** Sends the path as it is, unlike `fetch`, which would resolve `..` first. */
const get = (path, { method = 'GET', host = `127.0.0.1:${port}` } = {}) =>
  new Promise((resolve, reject) => {
    const outgoing = request({ port, host: '127.0.0.1', path, method, headers: { host } }, (response) => {
      let body = '';
      response.on('data', (chunk) => (body += chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    });
    outgoing.on('error', reject);
    outgoing.end();
  });

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'forgekit serve-'));
  await mkdir(join(folder, 'factory'));
  await writeFile(join(folder, 'secret.md'), 'secret');
  await writeFile(join(folder, 'factory/dashboard.html'), 'an old copy');
  await writeFile(join(folder, 'factory/board.json'), '{"jobs":[]}');
  await writeFile(join(folder, 'factory/tool.mjs'), 'code');
  server = await createDashboardServer(join(folder, 'factory'));
  port = await listen(server, 4900);
});
after(async () => {
  server.close();
  await rm(folder, { recursive: true, force: true });
});

describe('dashboard server', () => {
  it('serves the page of the installed skill, not an old copy in the project, and the board without caching', async () => {
    const [page, board] = [await get('/'), await get('/board.json')];

    assert.match(page.headers['content-type'], /^text\/html/);
    assert.equal(page.body, await readFile(new URL('../assets/dashboard.html', import.meta.url), 'utf8'));
    assert.equal(board.body, '{"jobs":[]}');
    assert.equal(board.headers['cache-control'], 'no-store');
  });

  it('listens on this machine only', () => {
    assert.equal(server.address().address, '127.0.0.1');
  });

  for (const [name, path, options, status] of [
    ['a foreign host name', '/', { host: 'evil.example' }, 403],
    ['a method that could change something', '/', { method: 'POST' }, 405],
    ['a path that climbs out', '/../secret.md', {}, 404],
    ['an encoded path that climbs out', '/..%2fsecret.md', {}, 404],
    ['an encoded backslash path that climbs out', '/..%5csecret.md', {}, 404],
    ['a file type it does not know', '/tool.mjs', {}, 404],
    ['an HTML file of the project', '/dashboard.html', {}, 404],
    ['a missing file', '/jobs/001/spec.md', {}, 404],
    ['a malformed URL', '/%zz', {}, 404],
  ]) {
    it(`refuses ${name}`, async () => {
      const response = await get(path, options);

      assert.equal(response.status, status);
      assert.doesNotMatch(response.body, /^secret$/);
    });
  }

  it('takes the next port when one is in use', async () => {
    const second = await createDashboardServer(join(folder, 'factory'));
    try {
      assert.ok((await listen(second, port)) > port);
    } finally {
      second.close();
    }
  });
});

describe('finding and stopping the dashboard', () => {
  const FIRST_PORT = 4930;
  let project;
  let other;
  let servers;

  const startAt = async (created, from = FIRST_PORT) => {
    servers.push(created);
    return listen(created, from);
  };
  const sendStop = (at, headers, host = `127.0.0.1:${at}`) =>
    new Promise((resolve, reject) => {
      const options = { port: at, host: '127.0.0.1', path: '/stop', method: 'POST', headers: { ...headers, host } };
      const outgoing = request(options, (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      });
      outgoing.on('error', reject);
      outgoing.end();
    });

  beforeEach(async () => {
    servers = [];
    project = await mkdtemp(join(tmpdir(), 'forgekit project-'));
    other = await mkdtemp(join(tmpdir(), 'forgekit other-'));
  });
  afterEach(async () => {
    for (const created of servers) {
      created.closeAllConnections();
      created.close();
    }
    await Promise.all([project, other].map((path) => rm(path, { recursive: true, force: true })));
  });

  it('finds the dashboard of this project behind those of another project and another program', async () => {
    await startAt(await createDashboardServer(other));
    await startAt(createServer((_, response) => response.end('something else')));
    const own = await startAt(await createDashboardServer(project));

    assert.equal(await findDashboard(project, FIRST_PORT), own);
  });

  it('finds nothing when only another project has a dashboard', async () => {
    await startAt(await createDashboardServer(other));

    assert.equal(await findDashboard(project, FIRST_PORT), null);
  });

  it('stops the dashboard of this project and leaves the other one running', async () => {
    const otherPort = await startAt(await createDashboardServer(other));
    await startAt(await createDashboardServer(project));

    assert.equal(await stopDashboard(project, FIRST_PORT), true);
    assert.equal(await findDashboard(project, FIRST_PORT), null);
    assert.equal(await findDashboard(other, FIRST_PORT), otherPort);
  });

  it('says that there was nothing to stop', async () => {
    assert.equal(await stopDashboard(project, FIRST_PORT), false);
  });

  it('refuses to stop without the id of the project or for a foreign host name', async () => {
    const at = await startAt(await createDashboardServer(project));
    const { headers } = await fetch(`http://127.0.0.1:${at}/`, { method: 'HEAD' });
    const id = headers.get('x-factory-project');

    assert.equal(await sendStop(at, {}), 405);
    assert.equal(await sendStop(at, { 'x-factory-stop': 'wrong' }), 405);
    assert.equal(await sendStop(at, { 'x-factory-stop': id }, 'evil.example'), 403);
    assert.equal(await findDashboard(project, FIRST_PORT), at);
  });
});

describe('dashboard page', () => {
  it('names the same agent for each step as SKILL.md', async () => {
    const [page, skill] = await Promise.all(
      ['../assets/dashboard.html', '../SKILL.md'].map((path) => readFile(new URL(path, import.meta.url), 'utf8')),
    );
    const list = page.match(/const STEP_AGENTS = \{(.*?)\};/s)[1];
    const shown = Object.fromEntries([...list.matchAll(/(\w+): '([\w-]+)'/g)].map(([, step, agent]) => [step, agent]));
    const rows = skill.split('\n').filter((line) => /^\| `(design|spec|gate|build)`(, `approval`)? +\|/.test(line));
    const documented = Object.fromEntries(
      rows.flatMap((row) => {
        const [, steps, agent] = row.split('|');
        return [...steps.matchAll(/`(\w+)`/g)].map(([, step]) => [step, agent.match(/`([\w-]+)`/)[1]]);
      }),
    );

    assert.deepEqual(shown, documented);
  });

  it('shows the progress of the planning with the steps of the factory', async () => {
    const page = await readFile(new URL('../assets/dashboard.html', import.meta.url), 'utf8');
    const list = page.match(/const PLAN_STEPS = \{(.*?)\};/s)[1];
    const shown = Object.fromEntries(
      [...list.matchAll(/(\w+): \[(.*?)\]/g)].map(([, kind, names]) => [kind, [...names.matchAll(/\w+/g)].map(String)]),
    );

    assert.deepEqual(shown, { ...STEPS, change: STEPS.change.slice(0, STEPS.change.indexOf('build')) });
  });
});
