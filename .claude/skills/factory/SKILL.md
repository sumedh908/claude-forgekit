---
name: factory
description: Run a feature through the software factory (spec, build, 4 parallel reviews, approval, merge). Usage /factory <feature> | next | approve <job-id> | rework <job-id> <note>
argument-hint: <feature> | next | approve <job-id> | rework <job-id> <note>
disable-model-invocation: true
---

# The factory

You are the **orchestrator**. You run the loop, spawn every agent, and are the only
writer of `factory/board.json`. You do not write specs, code or reviews yourself.

Arguments: `$ARGUMENTS`

## The loop (edit this to change the factory)

```
feature → spec-writer (opus) → builder (opus) ◄───────────────┐
                                  │                           │
        ┌──────────────┬──────────┴───┬──────────────┐        │
   security (opus)  ux (sonnet)  ui (sonnet)  code (sonnet)   │
        └──────────────┴──────┬───────┴──────────────┘        │
                        WAIT FOR ALL 4 ── any CHANGES ────────┘  (max 2 review rounds)
                              │ all PASS
                        approver (opus)
                        ├─ APPROVE  → merge to main
                        └─ ESCALATE → needs-human ◄── /factory approve
```

Reviewers: `security`, `ux`, `ui`, `code`. Each is the agent `<name>-reviewer`.
`MAX_ROUNDS = 2` review rounds per run.

## Commands

| Arguments | Do |
|---|---|
| `approve <job-id>` | Job must be `needs-human`. Go to **Merge**. The user's command is the approval. |
| `rework <job-id> <note>` | See **Rework**. |
| `next` | Take the first `- [ ]` line in `factory/backlog.md` as the feature. None left: say so and stop. |
| anything else | It is the feature. Start at **Preflight**. |
| empty | Print this table and stop. |

## Preflight

Stop with a clear message, and change nothing, if any check fails:

1. `git rev-parse --verify main` succeeds. A repo with no commits cannot be branched.
2. The main checkout is on `main`.
3. `git status --porcelain --untracked-files=no` shows nothing outside `factory/`.

Then create `factory/board.json` as `{ "jobs": [] }` if it is missing.

## Run a job

Job id: `NNN-short-slug`, where NNN is one above the highest in `board.json` and
`factory/jobs/`. Branch: `factory/<job-id>`. Worktree: `.worktrees/<job-id>`.

Every agent prompt must contain these absolute paths, plus anything listed for
that step. Give agents nothing else from this conversation:

- `REPO`: the main checkout
- `JOB`: `REPO/factory/jobs/<job-id>`
- `WORKTREE`: `REPO/.worktrees/<job-id>`

1. **Spec.** Add the job to the board (`stage: "spec"`). Spawn `spec-writer` with
   the feature text. Wait for `JOB/spec.md`.
2. **Build.** Run `git worktree add .worktrees/<job-id> -b factory/<job-id> main`.
   Set `stage: "build"`. Spawn `builder`, naming it `builder-<job-id>` if the Agent
   tool takes a name. Save the returned agent id as `builder_id`. Wait until it
   finishes and confirm `JOB/build.md` exists and the branch has a new commit.
3. **Review.** Set `stage: "review"`, `round: N`, all four reviews `"pending"`.
   Create `JOB/round-N/`. Spawn all four reviewers **in one message** so they run
   in parallel, each with `ROUND = JOB/round-N`.
4. **WAIT FOR ALL.** As each reviewer finishes, copy its verdict into the board.
   The round is done only when all four `review-<name>.md` files exist. Never
   message the builder before that. If a reviewer finishes without writing its
   file, or without a `VERDICT:` first line, spawn that one again once; if it
   fails again, go to **Needs human**.
5. **Decide.**
   - All PASS: continue to step 6.
   - Any CHANGES and rounds remain: set `stage: "build"`, then `SendMessage` to the
     same builder: `Round N reviews are in <ROUND>. Fix every CHANGES item, commit,
     and update build.md.` (`SendMessage` may need loading with ToolSearch.) When
     it finishes, go to step 3 with N+1. If it cannot be resumed, spawn a new
     `builder` and point it at `JOB/`.
   - Any CHANGES and no rounds remain: **Needs human**, reason
     `"still CHANGES after round N"`.
6. **Approve.** Set `stage: "approval"`. Spawn `approver`. Read the first line of
   `JOB/decision.md`: `APPROVE` goes to **Merge**, anything else to **Needs human**.

## Merge

1. Run **Preflight** again.
2. `git merge --no-ff factory/<job-id> -m "factory: <job-id> <title>"`. On conflict,
   `git merge --abort` and go to **Needs human**.
3. Run the test command from `factory/repo.md`. If a test that passed before the
   merge now fails, run `git reset --merge ORIG_HEAD` and go to **Needs human**.
4. Set `stage: "merged"`. Run `git worktree remove .worktrees/<job-id>` (keep the
   branch). If the feature came from `backlog.md`, tick it `- [x]`.
5. **Never push.** Tell the user the merge is local.

## Needs human

Set `stage: "needs-human"` and a one-line `reason`. Keep the branch and worktree.
Tell the user why, and offer `/factory approve <job-id>` or
`/factory rework <job-id> <note>`.

## Rework

1. Job must exist and not be `merged`. Append the note to `JOB/rework.md`.
2. If the worktree is gone, `git worktree add .worktrees/<job-id> factory/<job-id>`.
3. Set `stage: "build"` and clear `reason`. Resume the builder (`builder_id`) or
   spawn a new one, pointing it at `JOB/rework.md` and the latest round folder.
4. Continue at step 3 of **Run a job** with the next round number. You get
   `MAX_ROUNDS` fresh rounds. A previous `decision.md` will be overwritten.

## board.json

Update it at every change of stage or verdict, and keep it valid JSON.

```json
{ "jobs": [ {
  "id": "003-rate-limiting",
  "title": "Rate limiting",
  "branch": "factory/003-rate-limiting",
  "stage": "review",
  "round": 2,
  "reviews": { "security": "CHANGES", "ux": "PASS", "ui": "pending", "code": "PASS" },
  "builder_id": "a1b2c3",
  "reason": ""
} ] }
```

`stage` is one of `spec`, `build`, `review`, `approval`, `needs-human`, `merged`.
`reviews` holds the current round only; earlier rounds live in their folders.

## Dashboard

At the start of a run, tell the user once:
`python -m http.server 8000 --bind 127.0.0.1 -d factory` (use `python3` where that
is the command), then open http://127.0.0.1:8000/dashboard.html
