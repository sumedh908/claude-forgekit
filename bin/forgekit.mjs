#!/usr/bin/env node
import { run } from '../src/cli.mjs';

// A closed pipe (for example `| head`) must not stop an install half way through its report
process.stdout.on('error', (error) => {
  if (error.code !== 'EPIPE') throw error;
});

try {
  process.exitCode = await run(process.argv.slice(2), {
    isInteractive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    log: (line) => process.stdout.write(`${line}\n`),
  });
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
