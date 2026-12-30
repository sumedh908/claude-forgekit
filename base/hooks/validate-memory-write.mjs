#!/usr/bin/env node
// ForgeKit — agent write guard
// Event: PreToolUse(Write|Edit)
// Limits agents that declare this hook to these places in the project:
//   1. .claude/agent-memory/**
//   2. their own report files in a factory job folder, docs/factory/jobs/<job-id>/
//   3. docs/evals/*.md, for the agents that plan and audit evals
//   4. docs/architecture/*.md, for the architect
// Exit 0 = allow, Exit 2 = block. Never exits 1.

import { normalize, resolve as resolvePath } from 'path';

const JOB_FOLDER = String.raw`^docs/factory/jobs/\d{3,}-[a-z0-9-]+/`;
const REVIEW_REPORT = new RegExp(String.raw`${JOB_FOLDER}round-\d+/review-[a-z0-9-]+\.md$`);
const EVAL_DOCUMENT = String.raw`^docs/evals/[^/]+\.md$`;
const ARCHITECTURE_DOCUMENT = String.raw`^docs/architecture/[^/]+\.md$`;
/** Agents that write other files than only a review report. */
const FILES_BY_AGENT = new Map([
  ['architect', new RegExp(`${JOB_FOLDER}(design|spec-decision|decision)\\.md$|${ARCHITECTURE_DOCUMENT}`)],
  ['spec-writer', new RegExp(`${JOB_FOLDER}spec\\.md$`)],
  ['eval-planner', new RegExp(`${JOB_FOLDER}eval-plan\\.md$|${EVAL_DOCUMENT}`)],
  ['eval-auditor', new RegExp(`${REVIEW_REPORT.source}|${EVAL_DOCUMENT}`)],
]);

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      data += c;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

/** The path relative to the project root with forward slashes, or null when it is outside. */
function pathInProject(filePath, projectDir) {
  const target = resolvePath(filePath).replace(/\\/g, '/');
  const root = `${resolvePath(projectDir).replace(/\\/g, '/').replace(/\/$/, '')}/`;
  const fold = (path) => (process.platform === 'win32' ? path.toLowerCase() : path);
  return fold(target).startsWith(fold(root)) ? target.slice(root.length) : null;
}

/** Whether the path is a file this agent reports to. */
function isOwnReport(filePath, agentType) {
  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  if (!projectDir) return false;
  const relativePath = pathInProject(filePath, projectDir);
  // A plugin prefixes its agents' names: `plugin:architect`
  const agent = String(agentType ?? '').split(':').pop();
  return relativePath !== null && (FILES_BY_AGENT.get(agent) ?? REVIEW_REPORT).test(relativePath);
}

function block(message) {
  process.stderr.write(`[memory-guard] BLOCKED: ${message}\n`);
  process.exit(2);
}

async function main() {
  const raw = await readStdin();
  let filePath;
  let agentType;
  try {
    const data = JSON.parse(raw);
    filePath = data?.tool_input?.file_path;
    agentType = data?.agent_type;
  } catch {
    process.exit(0); // unparseable — allow
  }

  if (!filePath) process.exit(0); // no file_path in input — allow

  // Normalize: resolve . and .., unify separators, strip leading ./
  const normalized = normalize(filePath)
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');

  // Path traversal guard: reject any path that escapes upward before reaching an allowed folder
  if (normalized.startsWith('../')) {
    block(`Path traversal detected.\n  Path: ${filePath}`);
  }

  if (isOwnReport(filePath, agentType)) process.exit(0);

  // Covers both relative (.claude/agent-memory/…) and absolute (…/.claude/agent-memory/…)
  if (!normalized.includes('.claude/agent-memory/')) {
    block(
      `This agent may only write to .claude/agent-memory/<agent-name>/ ` +
        `or its own report in a factory job folder (docs/factory/jobs/<job-id>/). ` +
        `Agents for evals may also write docs/evals/*.md, and the architect docs/architecture/*.md\n` +
        `  Attempted path: ${filePath}\n` +
        `  To persist information, write to .claude/agent-memory/<agent-name>/<slug>.md`
    );
  }

  // Root-anchoring guard: a relative path (or one resolved against a cwd that
  // isn't the project root) can satisfy the substring check above while still
  // landing under the wrong directory (e.g. apps/bento-backend/.claude/agent-memory/).
  // Require CLAUDE_PROJECT_DIR and confirm the write target resolves under it.
  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  if (projectDir && pathInProject(filePath, projectDir) === null) {
    block(
      `Memory writes must resolve under the project root.\n` +
        `  Attempted path: ${filePath}\n` +
        `  Project root: ${resolvePath(projectDir)}\n` +
        `  Use \${CLAUDE_PROJECT_DIR}/.claude/agent-memory/<agent-name>/<slug>.md instead of a bare relative path.`
    );
  }

  process.exit(0); // within agent-memory, under the project root — allow
}

main().catch(() => process.exit(0));
