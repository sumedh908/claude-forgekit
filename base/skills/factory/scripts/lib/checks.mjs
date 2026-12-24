import { setTimeout as sleep } from 'node:timers/promises';
import { FactoryError } from './errors.mjs';
import { viewPullRequest } from './github.mjs';

const PASSED = Object.freeze(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const FAILED = Object.freeze(['FAILURE', 'ERROR', 'TIMED_OUT', 'STARTUP_FAILURE']);
// A person has to act on these: a cancelled run, or one that waits for approval
const HELD = Object.freeze(['CANCELLED', 'ACTION_REQUIRED', 'STALE']);
const MERGEABLE = Object.freeze(['CLEAN', 'HAS_HOOKS', 'UNSTABLE']);
// GitHub reports these when the main branch has moved on
const OUTDATED = Object.freeze(['BEHIND', 'DIRTY']);

/** Check runs and the older commit statuses, in one shape. */
function normalize(check) {
  const result = check.conclusion || check.state || '';
  return { name: check.name ?? check.context, url: check.detailsUrl ?? check.targetUrl ?? null, result };
}

/** Sorts normalized checks. Anything unknown counts as pending, never as passed. */
function sortChecks(checks) {
  const those = (results) => checks.filter(({ result }) => results.includes(result));
  const known = [...PASSED, ...FAILED, ...HELD];
  return { failed: those(FAILED), held: those(HELD), pending: checks.filter(({ result }) => !known.includes(result)) };
}

const namesOf = (checks) => checks.map(({ name }) => name).join(', ');

/**
 * What a pull request allows now.
 * @param {object} view from `viewPullRequest`
 * @param {string} sha the commit that was approved and tested
 * @returns {{outcome: string, reason?: string, failed?: object[], hasPassed?: boolean}} `pending` means ask again
 *   later. `hasPassed` says whether any check succeeded, because a pull request without checks is `ready` too
 */
export function judge(view, sha) {
  if (view.state !== 'OPEN') return { outcome: view.state.toLowerCase() };
  if (view.headRefOid !== sha) return { outcome: 'pending', reason: 'its latest commit is not the approved one' };
  const checks = (view.statusCheckRollup ?? []).map(normalize);
  const { failed, held, pending } = sortChecks(checks);
  if (pending.length) return { outcome: 'pending', reason: `checks are still running: ${namesOf(pending)}`, failed };
  if (failed.length) return { outcome: 'failed', failed };
  if (held.length) return { outcome: 'held', reason: `these checks need you: ${namesOf(held)}` };
  if (OUTDATED.includes(view.mergeStateStatus)) return { outcome: 'outdated' };
  if (MERGEABLE.includes(view.mergeStateStatus)) {
    return { outcome: 'ready', hasPassed: checks.some(({ result }) => result === 'SUCCESS') };
  }
  if (view.mergeStateStatus === 'UNKNOWN') return { outcome: 'pending', reason: 'GitHub is still checking it' };
  return { outcome: 'held', reason: 'the repository requires a review or another condition first' };
}

/**
 * Whether more checks may still appear, so that the result is not final yet. Otherwise a pull request could be
 * merged before its first check has started.
 * @param {{outcome: string}} result from `judge`
 * @param {{elapsedMs: number, hasChecks: boolean}} state
 * @param {{graceSeconds: number, settleSeconds: number}} times
 */
export function isTooEarly({ outcome }, { elapsedMs, hasChecks }, { graceSeconds, settleSeconds }) {
  if (['merged', 'closed', 'failed'].includes(outcome)) return false;
  return elapsedMs < (hasChecks ? settleSeconds : graceSeconds) * 1000;
}

/**
 * Waits until the checks of a pull request are over.
 * @param {{paths: object, project: object}} context
 * @param {{number: number}} pr
 * @param {string} sha
 * @returns {Promise<{outcome: string, reason?: string, failed?: object[]}>} never `pending`: after the timeout
 *   it is `failed` when a check has failed, otherwise `held`
 */
export async function waitForChecks({ paths, project }, pr, sha) {
  const { pollSeconds, timeoutMinutes } = project.checks;
  const start = Date.now();
  for (;;) {
    let result;
    let hasChecks = false;
    try {
      const view = await viewPullRequest(paths.root, project.pullRequests.repository, pr.number);
      hasChecks = Boolean(view.statusCheckRollup?.length);
      result = judge(view, sha);
    } catch (error) {
      if (!(error instanceof FactoryError)) throw error;
      result = { outcome: 'pending', reason: error.message }; // a short network problem must not end the wait
    }
    const elapsedMs = Date.now() - start;
    const isEarly = isTooEarly(result, { elapsedMs, hasChecks }, project.checks);
    if (result.outcome !== 'pending' && !isEarly) return result;
    if (elapsedMs >= timeoutMinutes * 60_000) {
      return result.failed?.length ? { ...result, outcome: 'failed' } : { ...result, outcome: 'held' };
    }
    await sleep(pollSeconds * 1000);
  }
}
