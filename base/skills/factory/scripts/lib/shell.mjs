import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { finished } from 'node:stream/promises';

const FAILED_TO_START = 127;

/**
 * Runs a command that the person confirmed for this project (setup or tests) and saves its output.
 * It needs a shell because such commands use pipes and `&&`. Never pass text from a job here.
 * @param {string} command from project.json
 * @param {{cwd: string, log: string}} options
 * @returns {Promise<number>} the exit code
 */
export async function runProjectCommand(command, { cwd, log }) {
  await mkdir(dirname(log), { recursive: true });
  const output = createWriteStream(log);
  output.write(`$ ${command}\n`);
  const child = spawn(command, { cwd, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(output, { end: false });
  child.stderr.pipe(output, { end: false });
  const code = await new Promise((resolve) => {
    child.on('error', (error) => {
      output.write(`${error.message}\n`);
      resolve(FAILED_TO_START);
    });
    child.on('close', (exitCode) => resolve(exitCode ?? 1));
  });
  output.end(`\nExit code: ${code}\n`);
  await finished(output);
  return code;
}
