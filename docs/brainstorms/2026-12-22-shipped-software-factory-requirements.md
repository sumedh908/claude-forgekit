# Requirements: Shipped Software Factory

**Date:** 2026-12-22
**Status:** implemented in 0.1.0-beta.3

## Problem Statement

The kit installs skills, agents and commands that each cover one step of delivery, and the person has to chain them by hand. `docs/spec.md` describes a software factory that runs the whole chain, and this repo already runs one for itself (`.claude/skills/factory`), but projects that install the package get nothing like it. They need a ready-to-use factory skill that takes a product brief, a feature request or a bug report to tested, reviewed, locally merged code. It runs on its own, involves a person only when one is needed, handles several jobs at once from separate sessions, and leaves a record a person can read.

## Requirements

**Packaging**

- R1. The factory ships in `base/` as a namespaced skill (`forgekit:factory`) plus whatever agents it needs, listed in `manifest.json` with everything it requires, and installs with `npx`. This repo's own factory in `.claude/` and `factory/` is not changed.
- R2. It reuses the agents and skills in `base/` wherever they fit, and adds a new one only where none does. Agent descriptions that limit an agent to its own skill are revised so the factory may use it.
- R3. It detects the project's language, test command and conventions, and assumes nothing specific to this repo.

**Structure (from `docs/spec.md`)**

- R39. The factory is simple and visual: one orchestrator skill, subagents and markdown files, small enough for a viewer to understand in a few minutes. The loop is drawn in the skill file, and editing it there changes the factory.
- R40. `docs/spec.md` is a reference only. This document defines the factory's loop, roles, rules and file formats.
- R41. The orchestrator spawns every agent. The builder commits on `factory/<job-id>` and tests against the spec's acceptance criteria. It is spawned as `builder-<job-id>`, and the same builder is resumed with `SendMessage` each round and pointed at the round folder. If it cannot be resumed, as in a new session, a new builder reads the job folder.
- R42. A review round is complete only when the file of every reviewer in that round exists. The builder is never resumed mid-round.
- R43. Sessions that share `board.json` change only their own job's entry, one write at a time, so no update is lost.

**Commands**

The skill is `forgekit:factory`; its first argument selects the action.

- R32. `init` sets the factory up in the project: its directories and state files, and git-ignore entries (R26), and tells the person how to open the dashboard. Running it again changes nothing that already exists. Other commands run before `init` say to run it first.
- R33. A spec or requirement, given as text or as a path to a document, creates a new job and starts it. The job keeps its own copy of the input.
- R34. `run <job-id>` runs that job, or resumes it from where it stopped (R12, R31).
- R35. `next` starts the next queued job that no session owns. The queue holds the jobs of a new-product plan (R6) and items in the factory's backlog file. If nothing is queued, it says so.
- R36. `approve <job-id>` approves a `needs-human` job, which then continues from the step where it stopped. This includes spec sign-off under `--signoff`. Approval does not skip the merge checks (R22, R30).
- R37. `rework <job-id>` starts a job again from the current main branch, with an optional note from the person. The earlier attempt's branch and records are kept.
- R38. An unknown job id, a command that does not fit the job's status, or no argument at all changes nothing and prints what can be done.

**Agents**

- R44. Every review agent can write its report into the job's folder under `docs/factory/`, the same way memory-limited agents write to their memory folder today. Agents limited to agent memory keep that access and gain the job folder, and agents that cannot write gain write access limited to these two places.
- R45. Under the factory, each review report starts with a verdict line. Used by their own skills, the review agents behave as they do now.
- R46. `code-gen-agent` gains a builder role, used only when the caller asks for it explicitly: it builds a whole job from the spec, fixes review findings, commits and writes `build.md`. Otherwise it behaves as it does now.
- R47. Each agent's model matches the severity of its task: the strongest model where a mistake can reach main unnoticed, lighter ones for narrow or low-risk checks. Models used by other skills do not change.

**Flows**

- R4. Feature flow: request, spec with testable acceptance criteria, spec gate (R7), build on a job branch, parallel reviews, fixes, approval, local merge.
- R5. Bug flow: as R4, but the bug is first reproduced by a test that fails before the fix. Features do not require tests written ahead of the build.
- R6. New-product flow: from a short brief in an empty folder, produce a design and an ordered list of jobs, then run each through the loop.
- R7. The spec gate is unattended by default: an approver agent judges the spec and acceptance criteria against the request and the codebase, and either lets the job continue or escalates to `needs-human`. A run started with `--signoff` stops for the person to approve the spec instead. For a new product, the gate covers the product spec and job list.

**Loop behavior**

- R8. Each job's state is written only by the orchestrator session that owns the job. Agents get context from files and write only their own output.
- R9. A review round finishes only when every reviewer in it has reported. The builder is resumed with the findings, for at most a set number of rounds (default 2). Later rounds run only the reviewers that requested changes.
- R10. A review uses the kit's existing review agents (see Roles), for a thorough result. No UX, UI or other new reviewers are added. Reviewers that do not apply to the diff (for example database review of a change with no database code) are skipped and shown as skipped.
- R11. A job ends in `needs-human` when the approver escalates, or when retries or review rounds run out. It carries a plain-language reason and what the person needs to decide, and the main branch is left unchanged. The person can approve the job (R36) or have it reworked (R37).
- R12. Job state is on disk and records each completed step, so a new session can rerun an unfinished job and resume from where it stopped, without repeating finished work.
- R13. Nothing is pushed, and no pull request or issue is created, without asking.
- R16. A failed step (an agent that stops or writes no output, a failed build or test) does not end the run. The orchestrator retries it or returns it to the builder, within a set limit (default 2 retries), then applies R11.
- R17. Existing skills that the factory needs gain a non-interactive mode, selected by arguments, in which they ask no questions and can be started by the orchestrator. Without the argument they behave as they do now.
- R18. For a new product, the factory asks the person its clarifying questions at intake (stack, test command, main branch and anything else it cannot work out), before the loop starts. This applies in unattended runs too. The first job sets up what the later checks depend on.
- R19. Approver decisions rest on evidence: each one records what was checked (spec, diff, test results, reviewer findings) and why it continues or escalates.
- R28. Before approving a merge, the final approver checks the fix commits for problems in the areas of reviewers that passed earlier and did not run again.

**Parallel jobs**

- R20. Several jobs can run at the same time, each from its own Claude Code session, each with a unique job id, branch, worktree and state. Two sessions starting together never get the same id.
- R21. A job is owned by one session at a time. Its status, owner and last update are kept on disk. Another session cannot run it unless the owner has stopped, and taking it over is recorded.
- R31. On every job start or resume, the factory verifies the saved status and state before acting: they are checked against the job branch, worktree and output files, and against whether another session owns the job. A mismatch is recorded and either corrected from that evidence or ends in `needs-human`. If it cannot tell whether the owner has stopped, it asks the person.
- R22. Merges into the main branch happen one at a time. If a merge conflicts or breaks a passing test, it is undone and the builder updates the branch on the new main, re-tests and is re-reviewed, for a set number of attempts (default 2) before R11.

**Git worktrees**

- R24. Every job is built, tested and reviewed in its own git worktree on its own branch. Jobs never edit files or switch branches in the main checkout.
- R25. A new worktree is made ready before the build (for example dependencies installed), using what was detected for the project (R3). A failure here is handled as in R16.
- R26. Factory state (board, jobs, backlog) is kept under `docs/factory/` in the main checkout, so every session and the dashboard see all jobs. Nothing the factory maintains is inside `.claude/`. The factory makes sure `docs/factory/` and worktrees are git-ignored in the installed project.
- R27. A worktree is removed after its job merges and is kept while the job is unfinished or `needs-human`. A session that resumes a job reuses its worktree, or recreates it from the job branch if it is missing. Uncommitted work is never deleted silently.
- R29. The kit's installed hooks, agents, skills, rules and the project's Claude guidelines apply inside a job's worktree as they do in the main checkout, including files that are not committed.
- R30. If the main checkout has uncommitted changes or another branch checked out when a job is ready to merge, the job stops at once as `needs-human` and asks the person to commit or switch back. The factory never stashes or discards their work.

**Saved state**

- R23. A person can understand any job from its saved files alone: what was asked, the current stage in plain words, a timeline of what happened, every verdict and decision with its reason, failures and retries, the owning session, and what happens next.

**Dashboard**

- R14. One self-contained HTML board shows jobs from all sessions by id and stage, reviewer verdicts per round and the job's markdown files, with `needs-human` jobs standing out.
- R15. It is served by a Node script, on the local machine only. Python is not required.

## Actors

- A1. Developer: installed the kit, starts runs, answers intake questions, handles `needs-human` jobs and signs off specs when asked.
- A2. Orchestrator: a Claude Code session running the factory skill. There can be several at once.
- A3. Agents: spec, build, review and approval subagents started by A2.

## Acceptance Examples

- AE1. Given a fresh project with the kit installed, when A1 requests a feature, the feature is built, reviewed and merged locally with tests passing, without further input.
- AE2. Given a bug report, when A1 starts a job, the job records a test that fails before the fix and passes after it, and the fix goes through the same reviews and merge.
- AE3. Given an empty folder, when A1 gives a short product brief and answers the intake questions, the result is a working, tested app built as several jobs in order.
- AE4. Given a reviewer still requests changes after the last round, the job becomes `needs-human`, and the main branch is unchanged.
- AE5. Given a merge that conflicts or breaks a passing test, the merge is undone and the job goes back to the builder. If it still fails after the last attempt, it becomes `needs-human`.
- AE6. Given a session that ended mid-job, when A1 starts a new one, the factory continues that job from the saved state.
- AE7. Given two sessions that each start a job in the same project, both run to completion with different ids, and their merges happen one after the other.
- AE8. Given a request that is ambiguous in a way the codebase cannot settle, when the approver judges the spec, the job becomes `needs-human` with the specific question.
- AE9. Given a run started with `--signoff`, the factory builds nothing until A1 approves the spec.
- AE10. Given an agent stops without writing its output, the factory retries that step and records both the failure and the retry.
- AE11. Given any job, when A1 reads only its saved files, they can tell what happened, why, and what is waiting on them.
- AE12. Given two jobs running at once, each changes files only in its own worktree, and the main checkout changes only when a job merges.
- AE13. Given a job whose worktree was deleted, when it is resumed, the worktree is recreated from the job branch and the job continues.
- AE14. Given uncommitted changes in the main checkout, when a job is ready to merge, it becomes `needs-human` asking A1 to commit them. After A1 does and resumes it, it continues from the merge step.
- AE15. Given a later round where a fix introduces a problem in the area of a reviewer that already passed, the final approver reports it and the job does not merge.
- AE16. Given a job running in a worktree, a kit hook that would block an action in the main checkout blocks it there too.
- AE17. Given saved state that says a step finished but its commit or output file is missing, when the job is resumed, the factory records the mismatch and redoes that step.
- AE18. Given a job recorded as running in another session, when A1 resumes it elsewhere, nothing runs until the factory has verified the owner stopped or A1 has confirmed it.
- AE19. Given a project without the factory set up, when A1 runs `init`, the directories and state exist, and a second `init` leaves existing jobs untouched.
- AE20. Given a path to a requirements document, when A1 passes it to the skill, a job is created from its content and started.
- AE21. Given a `needs-human` job, when A1 runs `rework <job-id>`, it restarts from the current main branch, and the earlier attempt can still be inspected.
- AE22. Given two queued jobs, when two sessions each run `next`, they start different jobs.
- AE23. Given a completed job, its folder and `board.json` entry match the layout and formats in "Loop and File Formats".
- AE24. Given two sessions updating `board.json` at the same moment, both jobs' entries are kept.
- AE25. Given a review round, each reviewer that applies writes its own report into the job folder, and a memory-limited reviewer is still blocked from writing anywhere else.
- AE26. Given any completed job, `.claude/` contains no factory state.

## Out of Scope

- Pushing, opening pull requests or deploying without being asked
- Fetching work from issue trackers (pasted text is enough for this version)
- Coordinating sessions on different machines or clones
- Changes to this repo's own factory

## Loop and File Formats

### Loop

```
request
  -> architect (spec) -> spec gate (approver, or the person with --signoff)
  -> builder (code-gen) <-------------------------------------+
  -> applicable review agents  (in parallel)                  |
  -> wait for all -- any CHANGES, rounds remain --------------+
  -> approver --- APPROVE  -> merge to main
              +-- ESCALATE -> needs-human  <- approve / rework
```

### Roles

| Role                         | Agent                             | Model  | Writes                            | Runs when                       |
| ---------------------------- | --------------------------------- | ------ | --------------------------------- | ------------------------------- |
| spec                         | `architect`                       | opus   | `spec.md`                         | every job                       |
| spec gate and final approval | `architect`, a new spawn each     | opus   | `spec-decision.md`, `decision.md` | every job                       |
| builder                      | `code-gen-agent`, builder role    | opus   | code, commits, `build.md`         | every job                       |
| security review              | `security-code-reviewer`          | opus   | `review-security.md`              | code or config changed          |
| code quality review          | `code-quality-reviewer`           | sonnet | `review-code.md`                  | source changed                  |
| test coverage review         | `test-coverage-reviewer`          | sonnet | `review-tests.md`                 | business logic changed          |
| performance review           | `performance-reviewer`            | sonnet | `review-performance.md`           | source or schema changed        |
| clean code review            | `clean-code-auditor`              | sonnet | `review-clean-code.md`            | source changed                  |
| database schema review       | `db-schema-reviewer`              | opus   | `review-db-schema.md`             | schema or migrations changed    |
| database query review        | `db-query-reviewer`               | sonnet | `review-db-query.md`              | data access code changed        |
| infrastructure review        | `infra-cicd-reviewer`             | opus   | `review-infra.md`                 | Terraform or CI/CD changed      |
| documentation review         | `documentation-accuracy-reviewer` | haiku  | `review-docs.md`                  | documented code or docs changed |

### Layout in an installed project

The kit's skill and agents install into `.claude/` as usual, because Claude Code loads them from there. Everything the factory maintains is under `docs/factory/`.

```
docs/factory/
  board.json                  durable state, drives the dashboard
  backlog.md                  queue for `next`: "- [ ] <feature>"
  jobs/003-rate-limiting/     one folder per job
    request.md                copy of the input
    status.md                 plain-language state and timeline
    spec.md
    spec-decision.md          spec gate result
    build.md
    round-1/                  one folder per review round
      review-<name>.md        one per reviewer that ran
    decision.md
    rework.md                 the person's notes
```

### board.json

```json
{
  "jobs": [
    {
      "id": "003-rate-limiting",
      "title": "Rate limiting",
      "branch": "factory/003-rate-limiting",
      "stage": "review",
      "round": 2,
      "reviews": {
        "security": "CHANGES",
        "code": "PASS",
        "db-schema": "skipped",
        "tests": "pending"
      },
      "owner": "<session id>",
      "status": "running",
      "updated": "2026-12-22T10:15:00Z",
      "reason": ""
    }
  ]
}
```

- `stage`: `queued`, `spec`, `build`, `review`, `approval`, `needs-human`, `merged`.
- `reviews` has one entry per review agent, named as in its report file: `pending`, `PASS`, `CHANGES` or `skipped`.

### Verdicts

- Each review file starts with `VERDICT: PASS` or `VERDICT: CHANGES`.
- Each decision file starts with `APPROVE` or `ESCALATE`.
- Agents get context from files, not the conversation, and write only their own file.

### Dashboard

One self-contained HTML file, served from the installed skill so that a kit update also updates it. It polls `board.json`. Jobs are cards moving across the loop's stages. Each review round is a row of reviewer chips that fill in as verdicts arrive. `needs-human` jobs stand out. Clicking a card opens its markdown files. Clean and minimal.

## Open Questions

Answered:

- [x] Skills that cannot be started by the model or that stop to ask: give them a non-interactive mode through arguments (R17).
- [x] Agents limited to their own skill: reuse them with revised descriptions (R2).
- [x] Failing tests before the build: bugs only (R5).
- [x] Second review round: only the reviewers that failed (R9).
- [x] New product with no `main` branch or test command: ask the user (R18).
- [x] Name: use the namespace prefix, `forgekit:factory` (R1). The folder-name check against built-ins is settled.
- [x] Limits: 2 each for review rounds, step retries and merge attempts (R9, R16, R22).
- [x] Resuming: keep enough state to rerun a job from where it stopped (R12).
- [x] Problems that passed reviewers would miss: the final approver checks the fix commits (R28).
- [x] Uncommitted changes in the main checkout: stop the job and ask the user to commit (R30).
- [x] Worktrees: all existing hooks, agents, rules and Claude guidelines apply inside them (R29).
- [x] Knowing whether a job's owner has stopped: keep job status and state on disk and verify them on each job start or resume (R21, R31).
- [x] Reviewers cannot write reports: all review agents get write access to the job folder, like their memory folder (R44, R45). No new reviewers (R10).
- [x] Builder: give `code-gen-agent` a builder role for explicit calls (R46).
- [x] Models: chosen by the severity of each agent's task (R47).
- [x] `docs/spec.md`: reference only (R40).
- [x] State location: under `docs/`, nothing in `.claude/` (R26).

For planning:

- [x] Reused agents each pin one model. The factory passes the model when it spawns an agent, which takes precedence over the pin.

## Decisions made in planning

- **No new agent.** `architect` writes the spec and also acts as approver, each time as a new spawn.
- **R17:** no skill needed a non-interactive mode. The architect reads the slice rules of `prd-to-tasks` from a shared file.
- **Review bar:** `CRITICAL` and `HIGH` findings give `CHANGES`. The final approval uses the same bar: lesser problems are listed as known limits and reported at the merge.
- **R22:** the main branch is merged into the job branch and tested in the worktree first. The main branch changes only when that passes, so there is no broken merge to undo.
- **R26:** `docs/factory/` and `.worktrees/` each hold a `.gitignore` that ignores everything, so that `init` leaves no uncommitted change.
- **Added state:** `project.json` (main branch, commands, limits), `logs/` and `attempt-<n>/` in a job folder, and more fields per job in `board.json`. The script `scripts/factory.mjs` is the only writer of `board.json` and `status.md`.
- **R21:** Claude Code has no documented way to tell whether another session is alive, so the person is always asked before a takeover.

## Ideas from community factories

Seen only as search summaries; read the source before adopting.

- A human test gate and re-running only the reviewers that asked for changes: <https://github.com/DevJom/factory-skill>
- A test-writer step ahead of the builder: <https://github.com/Anishyou/claude-factory-skill>
- The same loop packaged as a plugin with a live dashboard: <https://github.com/b00y0h/software-factory>
