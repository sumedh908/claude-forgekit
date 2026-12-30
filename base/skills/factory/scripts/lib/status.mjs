import { join } from 'node:path';
import { readText, writeAtomic } from './files.mjs';
import { describeBlockers } from './schedule.mjs';

const TIMELINE = '## Timeline';

const STAGE_TEXT = Object.freeze({
  queued: 'Waiting in the queue',
  spec: 'Planning the work and checking the plan',
  build: 'Building the change',
  review: 'Being reviewed',
  approval: 'In final approval and merge',
  'pull-request': 'Pull request open',
  'needs-human': 'Stopped, waiting for a person',
  merged: 'Done',
});

const NEXT_TEXT = Object.freeze({
  design: 'The architect designs the product.',
  spec: 'The spec writer writes the spec.',
  gate: 'The spec is judged against the request and the codebase.',
  build: 'The builder works on the job branch.',
  review: 'The reviewers report on the change.',
  approval: 'The final approver checks the change against the spec.',
  merge: 'The branch is tested with the latest main branch and merged through a pull request.',
  queue: 'The jobs in the spec are added to the queue.',
});

/** Keeps text from an agent or a person on one line, so that it cannot add its own headings. */
export const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

function nextText(job) {
  if (job.stage === 'merged') return 'Nothing. The job is finished.';
  if (job.stage === 'needs-human') {
    return [
      'A person decides:',
      '',
      `- \`/forgekit:factory approve ${job.id}\` accepts and continues from here`,
      `- \`/forgekit:factory rework ${job.id} <note>\` starts again from the main branch`,
    ].join('\n');
  }
  if (job.stage === 'pull-request' && job.status === 'waiting') {
    if (job.isHeld) {
      return 'You review the pull request and merge it on GitHub. The factory notices that when it runs next.';
    }
    return [
      'The pull request waits for a person:',
      '',
      '- Merge it on GitHub. The factory notices that when it runs next.',
      `- Or do what it still needs, then \`/forgekit:factory run ${job.id}\` merges it`,
    ].join('\n');
  }
  if (job.stage === 'queued') {
    const waitsFor = job.waitsFor ?? job.after.map((id) => ({ id, files: [] }));
    if (waitsFor.length) return `It continues when these are merged: ${describeBlockers(waitsFor)}.`;
    return 'It continues when a place is free. `/forgekit:factory next` starts it.';
  }
  return NEXT_TEXT[job.next] ?? 'The next step starts.';
}

function reviewTable(job) {
  const rows = Object.entries(job.reviews).map(
    ([name, verdict]) => `| ${name} | ${verdict} | ${oneLine(job.skipReasons[name])} |`,
  );
  if (!rows.length) return [];
  const header = ['| Review | Result | Note |', '| --- | --- | --- |'];
  return ['## Reviews', '', `Round ${job.round}.`, '', ...header, ...rows, ''];
}

function render(job, timeline) {
  return [
    `# ${oneLine(job.title)}`,
    '',
    `- **Job:** ${job.id} (${job.kind})`,
    `- **Stage:** ${STAGE_TEXT[job.stage]}`,
    ...(job.reason ? [`- **Why it stopped:** ${oneLine(job.reason)}`] : []),
    `- **Branch:** ${job.branch}`,
    ...(job.pr ? [`- **Pull request:** ${job.pr.url}`] : []),
    `- **Owning session:** ${job.owner || 'none'}`,
    ...(job.ownerName ? [`- **Who:** ${oneLine(job.ownerName)}`] : []),
    `- **Last update:** ${job.updated}`,
    '',
    'What was asked is in `request.md`.',
    '',
    '## What happens next',
    '',
    nextText(job),
    '',
    ...reviewTable(job),
    TIMELINE,
    '',
    ...timeline,
    '',
  ].join('\n');
}

/**
 * Rebuilds a job's `status.md`, keeping its timeline and adding the new entries.
 * @param {string} folder the job folder
 * @param {object} job
 * @param {string[]} notes what happened
 */
export async function writeStatus(folder, job, notes) {
  const path = join(folder, 'status.md');
  const [, earlier = ''] = ((await readText(path)) ?? '').split(`${TIMELINE}\n`);
  const entries = notes.map((note) => `- ${job.updated}: ${oneLine(note)}`);
  await writeAtomic(path, render(job, [...earlier.split('\n').filter(Boolean), ...entries]));
}
