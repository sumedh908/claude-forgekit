#!/usr/bin/env node
// Serves the factory dashboard on this machine only. Read-only: the page that ships with
// this skill, and the files of docs/factory.
// Usage: node serve.mjs [--port <number>]

import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { findRoot, pathsOf } from './lib/context.mjs';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4780;
const PORT_ATTEMPTS = 10;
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

async function handle(folder, request, response) {
  if (!isLocalHost(request.headers.host)) return reply(response, 403, 'Forbidden');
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
  const realFolder = await realpath(folder);
  return createServer((request, response) => {
    handle(realFolder, request, response).catch((error) => {
      console.error(`Could not serve ${request.url}: ${error.message}`);
      if (!response.headersSent) reply(response, 500, 'Could not read the file');
      else response.destroy();
    });
  });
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

async function main() {
  const { values } = parseArgs({ options: { port: { type: 'string', default: String(DEFAULT_PORT) } } });
  const { state } = pathsOf(await findRoot(process.cwd()));
  const server = await createDashboardServer(state);
  console.log(`Factory dashboard: http://${HOST}:${await listen(server, Number(values.port))}/  (Ctrl+C to stop)`);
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
