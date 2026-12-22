import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDashboardServer, listen } from './serve.mjs';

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
