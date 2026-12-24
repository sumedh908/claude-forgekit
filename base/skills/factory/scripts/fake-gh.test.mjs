// Stands in for the GitHub CLI in the factory's tests. It is named like a test so that the installer leaves it out.
// Its state is docs/factory/gh.json in the project, and its GitHub is the bare repository docs/factory/remote.git.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const STATE = 'docs/factory/gh.json';
const REMOTE = 'docs/factory/remote.git';
const args = process.argv.slice(2);

const git = (...command) => execFileSync('git', ['-C', REMOTE, ...command], { encoding: 'utf8' }).trim();
const option = (name) => {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
  return args[index]?.includes('=') ? args[index].slice(name.length + 1) : args[index + 1];
};

function fail(message) {
  console.error(message);
  process.exit(1);
}

const headOf = (pr) => pr.mergedHead ?? git('rev-parse', `refs/heads/${pr.branch}`);

const describe = (state, pr) => ({
  number: pr.number,
  url: pr.url,
  state: pr.state,
  headRefOid: headOf(pr),
  isCrossRepository: false,
  mergeStateStatus: state.mergeStateStatus,
  statusCheckRollup: state.checks,
  mergeCommit: pr.mergeCommit ? { oid: pr.mergeCommit } : null,
});

function merge(pr) {
  const head = headOf(pr);
  const tree = git('merge-tree', '--write-tree', 'main', head);
  const identity = ['-c', 'user.name=GitHub', '-c', 'user.email=github@example.com'];
  const commit = git(...identity, 'commit-tree', tree, '-p', 'main', '-p', head, '-m', `Merge #${pr.number}`);
  git('update-ref', 'refs/heads/main', commit);
  Object.assign(pr, { state: 'MERGED', mergedHead: head, mergeCommit: commit });
}

/** What happens on GitHub before the next look at the pull request. */
function applyNextEvent(state, pr) {
  const { moveMainTo, merged, ...changes } = state.events.shift() ?? {};
  Object.assign(state, changes);
  if (moveMainTo) git('update-ref', 'refs/heads/main', `refs/heads/${moveMainTo}`);
  if (merged) merge(pr);
}

const COMMANDS = {
  'repo view': (state) => ({
    url: state.repository,
    viewerPermission: state.permission,
    mergeCommitAllowed: true,
    squashMergeAllowed: true,
  }),
  'pr list': (state) =>
    state.prs.filter(({ branch }) => branch === option('--head')).map((pr) => describe(state, pr)),
  'pr create': (state) => {
    const number = state.prs.length + 1;
    const url = `https://github.com/me/app/pull/${number}`;
    const text = { title: option('--title'), body: readFileSync(option('--body-file'), 'utf8') };
    state.prs.push({ number, url, state: 'OPEN', branch: option('--head'), base: option('--base'), ...text });
    return url;
  },
  'pr edit': (state, pr) => {
    Object.assign(pr, { title: option('--title'), body: readFileSync(option('--body-file'), 'utf8') });
    return pr.url;
  },
  'pr view': (state, pr) => {
    applyNextEvent(state, pr);
    return describe(state, pr);
  },
  'pr merge': (state, pr) => {
    if (state.refuseMerge) fail('the merge is not allowed');
    if (option('--match-head-commit') !== headOf(pr)) fail('the head commit has changed');
    merge(pr);
    return '';
  },
  'run view': (state) => state.failedLog,
};

if (args.length) {
  const state = JSON.parse(readFileSync(STATE, 'utf8'));
  if (state.offline) fail('error connecting to api.github.com');
  const pr = state.prs.find(({ number }) => String(number) === args[2]);
  const answer = COMMANDS[args.slice(0, 2).join(' ')](state, pr);
  writeFileSync(STATE, JSON.stringify(state));
  console.log(typeof answer === 'string' ? answer : JSON.stringify(answer));
}
