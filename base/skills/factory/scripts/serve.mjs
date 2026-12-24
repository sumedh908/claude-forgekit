#!/usr/bin/env node
// Serves the factory dashboard on this machine only. Read-only: the page that ships with
// this skill, and the files of docs/factory. The one request that acts is the one that stops it.
// Usage: node serve.mjs [--open | --stop] [--port <number>]
//   --open  opens the browser too, unless the dashboard of this project already runs
//   --stop  stops the dashboard of this project

import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openBrowser } from './lib/browser.mjs';
import { findRoot, openContext, pathsOf } from './lib/context.mjs';
import { newsOf, pullState } from './lib/share.mjs';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4780;
const PORT_ATTEMPTS = 10;
const PROBE_TIMEOUT_MS = 1000;
const CLOSE_TIMEOUT_MS = 1000;
/** How often the state of the team is taken over, when it is shared. */
const TEAM_POLL_MS = 60_000;
const PROJECT_HEADER = 'X-Factory-Project';
const STOP_HEADER = 'X-Factory-Stop';
const STOP_PATH = '/stop';
const STOP_HINT = 'Stop it when you no longer need it: /forgekit:factory dashboard stop';
const HOST_NAMES = Object.freeze(['127.0.0.1', 'localhost']);
// Not a copy in the project, which would stay behind when the kit is updated
const PAGE = fileURLToPath(new URL('../assets/dashboard.html', import.meta.url));
const PAGE_TYPE = 'text/html; charset=utf-8';
const CONTENT_TYPES = Object.freeze({
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
});
const HEADERS = Object.freeze({
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
});

const addressOf = (port, path = '/') => `http://${HOST}:${port}${path}`;

/** Tells the dashboard of one project from that of another. */
const projectIdOf = async (folder) => createHash('sha256').update(await realpath(folder)).digest('hex');

/** Rejects a web page that reaches this server through a host name of its own (DNS rebinding). */
const isLocalHost = (header) => HOST_NAMES.includes(String(header ?? '').replace(/:\d+$/, ''));

function decodePath(url) {
  try {
    return decodeURIComponent(new URL(url, `http://${HOST}`).pathname);
  } catch {
    return null; // not a valid URL
  }
}

/** @returns {Promise<string|null>} the real file for a path, or null when it is not one to serve */
async function resolveFile(folder, path) {
  const name = path.slice(1);
  if (name.includes('\0') || !Object.hasOwn(CONTENT_TYPES, extname(name))) return null;
  // The real path, so that a link inside the folder cannot lead out of it
  const file = await realpath(join(folder, name)).catch(() => null);
  if (!file) return null;
  const inside = relative(folder, file);
  return inside === '..' || inside.startsWith(`..${sep}`) || inside.includes(':') ? null : file;
}

function reply(response, status, body, type = CONTENT_TYPES['.md']) {
  response.writeHead(status, { ...HEADERS, 'Content-Type': type });
  response.end(body);
}

/**
 * A web page of another origin cannot send the header: the browser asks first with OPTIONS, which is refused.
 */
const isStopRequest = ({ method, url, headers }, projectId) =>
  method === 'POST' && url === STOP_PATH && headers[STOP_HEADER.toLowerCase()] === projectId;

function stopServer(server, response) {
  response.setHeader('Connection', 'close');
  response.once('finish', () => {
    server.close();
    server.closeIdleConnections();
    // An open tab may keep its connection busy
    setTimeout(() => server.closeAllConnections(), CLOSE_TIMEOUT_MS).unref();
  });
  reply(response, 200, 'Stopped');
}

async function handle({ folder, projectId, server }, request, response) {
  response.setHeader(PROJECT_HEADER, projectId);
  if (!isLocalHost(request.headers.host)) return reply(response, 403, 'Forbidden');
  if (isStopRequest(request, projectId)) return stopServer(server, response);
  if (request.method !== 'GET') return reply(response, 405, 'Method not allowed');
  const path = decodePath(request.url);
  if (path === '/') return reply(response, 200, await readFile(PAGE), PAGE_TYPE);
  const file = path && (await resolveFile(folder, path));
  if (!file) return reply(response, 404, 'Not found');
  return reply(response, 200, await readFile(file), CONTENT_TYPES[extname(file)]);
}

/**
 * @param {string} folder the `docs/factory` folder
 * @returns {Promise<import('node:http').Server>} a server that does not listen yet
 */
export async function createDashboardServer(folder) {
  const context = { folder: await realpath(folder), projectId: await projectIdOf(folder) };
  const server = createServer((request, response) => {
    handle({ ...context, server }, request, response).catch((error) => {
      console.error(`Could not serve ${request.url}: ${error.message}`);
      if (!response.headersSent) reply(response, 500, 'Could not read the file');
      else response.destroy();
    });
  });
  return server;
}

/** Listens on the port, or on the next free one. */
export async function listen(server, port) {
  for (let candidate = port; ; candidate++) {
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(candidate, HOST, () => {
          server.off('error', reject);
          resolve();
        });
      });
      return server.address().port;
    } catch (error) {
      if (error.code !== 'EADDRINUSE' || candidate - port >= PORT_ATTEMPTS) throw error;
    }
  }
}

async function probe(port, projectId) {
  try {
    const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
    const response = await fetch(addressOf(port), { method: 'HEAD', redirect: 'manual', signal });
    return response.headers.get(PROJECT_HEADER) === projectId;
  } catch {
    return false; // nothing answers there, or it does not speak HTTP
  }
}

/**
 * Looks at every port that `listen` could have chosen.
 * @param {string} folder the `docs/factory` folder
 * @param {number} port the first port
 * @returns {Promise<number|null>} the port of the running dashboard of this project
 */
export async function findDashboard(folder, port) {
  const projectId = await projectIdOf(folder);
  const ports = Array.from({ length: PORT_ATTEMPTS + 1 }, (_, i) => port + i);
  const matches = await Promise.all(ports.map((candidate) => probe(candidate, projectId)));
  return ports.find((_, i) => matches[i]) ?? null;
}

/**
 * @param {string} folder the `docs/factory` folder
 * @param {number} port the first port to look at
 * @returns {Promise<boolean>} false when the dashboard of this project was not running
 * @throws {Error} when it refuses to stop
 */
export async function stopDashboard(folder, port) {
  const running = await findDashboard(folder, port);
  if (running === null) return false;
  const headers = { [STOP_HEADER]: await projectIdOf(folder) };
  const response = await fetch(addressOf(running, STOP_PATH), { method: 'POST', headers });
  if (!response.ok) throw new Error(`The dashboard at ${addressOf(running)} did not stop (${response.status}).`);
  return true;
}

/** Takes over the state of the team now and then, until the server stops. A problem is shown once. */
function followTeam(server) {
  let shown = null;
  let timer;
  const update = async () => {
    let problem;
    try {
      const context = await openContext(process.cwd());
      await pullState(context);
      problem = newsOf(context).shareProblem;
    } catch (error) {
      problem = error.message;
    }
    if (problem && problem !== shown) console.error(problem);
    shown = problem;
    if (server.listening) timer = setTimeout(update, TEAM_POLL_MS).unref();
  };
  server.once('close', () => clearTimeout(timer));
  update();
}

async function start(folder, port) {
  const server = await createDashboardServer(folder);
  const url = addressOf(await listen(server, port));
  console.log(`Factory dashboard: ${url}  (Ctrl+C to stop)\n${STOP_HINT}`);
  followTeam(server);
  return url;
}

async function startAndOpen(folder, port) {
  const running = await findDashboard(folder, port);
  if (running !== null) {
    console.log(`Factory dashboard: ${addressOf(running)}  (already running)\n${STOP_HINT}`);
    return;
  }
  const url = await start(folder, port);
  if (!(await openBrowser(url))) console.log('No browser could be started. Open the address yourself.');
}

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: String(DEFAULT_PORT) },
      open: { type: 'boolean' },
      stop: { type: 'boolean' },
    },
  });
  const { state } = pathsOf(await findRoot(process.cwd()));
  const port = Number(values.port);
  if (values.stop) {
    const isStopped = await stopDashboard(state, port);
    console.log(isStopped ? 'The factory dashboard is stopped.' : 'The factory dashboard is not running.');
  } else if (values.open) await startAndOpen(state, port);
  else await start(state, port);
}

if (process.argv[1] && (await realpath(process.argv[1])) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    const isMissing = error.code === 'ENOENT';
    console.error(isMissing ? 'The factory is not set up here. Run "/forgekit:factory init" first.' : error.message);
    process.exitCode = 1;
  }
}
