---
paths:
  - '**/server.ts'
  - '**/server.js'
  - '**/app.ts'
  - '**/app.js'
  - '**/workers/**/*.ts'
  - '**/workers/**/*.js'
  - '**/scripts/**/*.ts'
  - '**/scripts/**/*.js'
---

# Node.js Coding Conventions

> ForgeKit coding standards for Node.js server-side code. Applies to server entry points, workers, and scripts.
> For language-level JavaScript conventions (naming, async/await, ESM), see `javascript.md`.
> For Express.js framework wiring (routing, middleware order, error handling), see `express.md`.

## Module System

- ESM (`import`/`export`) for all new Node.js code; set `"type": "module"` in `package.json`
- Use `.cjs` extension for CommonJS files that must coexist in an ESM package; never mix `require` and `import` in the same file
- `createRequire(import.meta.url)` when a CommonJS-only dependency must be loaded from an ESM module
- `import.meta.url` and `fileURLToPath` for `__dirname` / `__filename` equivalents in ESM:
  ```ts
  import { fileURLToPath } from 'node:url';
  const __dirname = fileURLToPath(new URL('.', import.meta.url));
  ```
- Prefix Node.js built-in imports with `node:` protocol: `import fs from 'node:fs/promises'`

## Environment and Configuration

- Load environment variables once in a dedicated config module (`src/config.ts`); validate with Zod or `envalid` at startup — fail fast on missing required vars
- Never scatter `process.env` reads across business logic files; only the config module reads `process.env`
- `dotenv` for local development only; in production, inject env vars through the deployment platform

## Graceful Shutdown

- Listen for `SIGTERM` and `SIGINT` signals in the server entry point
- On shutdown: stop accepting new connections (`server.close()`), drain in-flight requests, close DB connections and message queue clients, then `process.exit(0)`
- Set a hard timeout (e.g. 10 s) after which `process.exit(1)` fires — never hang indefinitely
- Register uncaught exception and unhandled rejection handlers that log the error and trigger shutdown:
  ```ts
  process.on('uncaughtException', (err) => {
    logger.fatal(err);
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    logger.fatal(reason);
    process.exit(1);
  });
  ```

## Streams

- `stream.pipeline` (or its `node:stream/promises` async variant) over `.pipe()` — it propagates errors and cleans up automatically
- Respect backpressure: check the return value of `writable.write()`; pause the readable when it returns `false`
- Prefer async iteration (`for await (const chunk of readable)`) over `'data'` events for consuming streams
- `Transform` streams for data mutation in pipelines; avoid reading entire stream into memory before processing

## EventEmitter

- Remove all listeners when they are no longer needed: `emitter.off(event, handler)` or `emitter.removeAllListeners(event)`
- Call `emitter.setMaxListeners(n)` when the default of 10 listeners is legitimately exceeded; never suppress the warning without increasing the limit
- Type-safe events with TypeScript: extend `EventEmitter` or use a typed event emitter library (e.g. `eventemitter3`)
- Do not emit synchronously inside a constructor — use `process.nextTick(() => emitter.emit(...))` so listeners have a chance to register

## File System

- `node:fs/promises` exclusively; never synchronous `fs` methods (`readFileSync`, `writeFileSync`) in hot request paths
- Never call `fs.readFileSync`, `fs.existsSync`, or `JSON.parse(fs.readFileSync(...))` at module load time (outside any function) — synchronous I/O at module scope throws if the file is absent (crashing the process before any request is served) and increases cold-start time in serverless environments; lazy-load inside a function or guard with an env flag:
  ```ts
  let cachedSpec: object | null = null;
  function getSpec() {
    if (!cachedSpec)
      cachedSpec = yaml.parse(fs.readFileSync('dist/spec.yaml', 'utf8'));
    return cachedSpec;
  }
  ```
- `path.join()` for path concatenation (cross-platform); `path.resolve()` only when an absolute path is explicitly required
- `fs.constants.F_OK` / `fs.access()` to check file existence; avoid relying on error codes from `open` as a substitute

## npm Scripts and Cross-Platform Compatibility

- `package.json` scripts must be cross-platform — Unix shell commands (`cp`, `rm -rf`, `mkdir -p`) do not exist on Windows and cause builds to fail silently
- Use Node.js built-ins or cross-platform packages instead:
  - Copy: `node -e "require('fs').cpSync('src/docs', 'dist/docs', {recursive:true})"` or `copyfiles`
  - Remove: `node -e "require('fs').rmSync('dist', {recursive:true, force:true})"` or `rimraf`
  - Create directory: `node -e "require('fs').mkdirSync('dist', {recursive:true})"` or `mkdirp`
- A `cp -r` in a build script that succeeds locally but fails on the CI/CD OS will produce a deployable artifact that crashes at runtime

## Logging

- No `console.log`, `console.warn`, or `console.error` in committed server code — use a structured logger (e.g. `pino`, `winston`)
- Emit logs as JSON objects with at minimum: `level`, `timestamp`, `message`, `requestId`
- Log at the correct level: `debug` for tracing, `info` for lifecycle events, `warn` for recoverable anomalies, `error`/`fatal` for failures
- Never log secrets, passwords, tokens, or full request bodies containing PII

## Worker Threads

- `worker_threads` for CPU-bound tasks (hashing, image processing, heavy computation) — not for I/O-bound work (I/O is already non-blocking via the event loop)
- Communicate between main thread and workers exclusively via `MessagePort`; avoid shared `SharedArrayBuffer` unless the performance requirement is proven
- Terminate idle workers; never leak `Worker` instances without calling `worker.terminate()`

## Security

- Never use `eval`, `new Function(string)`, or `vm.runInNewContext` with user-provided input
- `child_process.execFile` over `child_process.exec` for shell commands — avoids shell injection by passing args as an array
- Validate and sanitize all external input (env vars, CLI args, IPC messages) before use; treat nothing from outside the process boundary as trusted
