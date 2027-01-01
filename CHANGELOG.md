# Changelog

## [Unreleased]

## [0.1.0-beta.17] - 2026-12-30

### Added

- `architect` designs whole applications and large components, in the factory or when you ask for it in any session. It
  can save a design in `docs/architecture/`.
- An architecture guide for monoliths, monorepos, microservices, serverless, queues, message brokers, frontends, data
  pipelines, multi-tenant and LLM systems. The architect reads the sections that fit.
- The factory has a `design` step for a new product: an architect designs it before the spec is written. Products that
  are planned already continue without it.
- The dashboard shows how far the planning of a job is.

### Changed

- `architect` has five explicit roles: factory role, researcher, plan reviewer, designer and adviser. As an approver it
  no longer reads instructions to ask you questions, which nobody could answer.
- Both approvals of a factory job also judge the architecture: data with two owners, bypassed boundaries, broken
  contracts, and work that is lost or done twice when a step fails.
- `/task-planner` also checks a plan for structural gaps, and `/tdd` asks the architect a precise question about the
  interface.
- The factory uses less context: shorter descriptions of the database reviewers, and setup instructions that load only
  for `/forgekit:factory init`.
- `eval-planner` and `eval-auditor` can write only their own reports: in the job folder and as Markdown in `docs/evals/`.
  An `output_path` elsewhere is blocked.
- `spec-writer` runs on Sonnet instead of Opus. The approval of the spec stays on Opus.
- The factory uses the model that each agent file names. Only the builder still gets Opus from the factory.

### Fixed

- The final approval of a factory job takes your rework notes into account when it writes its scenarios.
- `eval-auditor` searches the worktree of the job, not the main checkout.
- A reviewer that skipped a round gets its latest earlier report.
- The final approval can stop the application that it started.
- The first job of a new product no longer stops because the setup command fails before the project exists. Every failing
  test of that job counts as new.
- The factory plans each job from the latest main branch. Before, it read your checkout, which can be older after a
  pull request was merged on GitHub.
- The builder of a factory job no longer creates scratch files, which could stop a finished job.

## [0.1.0-beta.16] - 2026-12-24

### Added

- The state of the factory can be shared with a team through the branch `factory-state`. Teammates see running, waiting
  and finished jobs in their dashboard and on GitHub, and can continue a job on their machine. It is off until you allow
  it in `/forgekit:factory init`. Run `init` again in a project that is set up already.
- `/forgekit:factory resume` shows where the factory stands and continues it. `/forgekit:factory handoff <job-id>` gives
  a running job back for somebody else.

### Changed

- With sharing on, jobs also wait for unmerged jobs of teammates that change the same files. Each person has 3 places.

## [0.1.0-beta.15] - 2026-12-24

### Added

- The factory runs up to 3 jobs at the same time and keeps to that limit over all sessions. Further jobs wait in the
  queue. Use `"parallel": { "max": 1 }` in `docs/factory/project.json` if tests share a database or a port.
- Jobs that change the same files are not built at the same time. The second one waits until the first is merged, and
  its spec is then checked again. `parallel.ignore` lists files that must not make jobs wait, such as a changelog.

### Changed

- `/forgekit:factory next` works through all queued jobs and the backlog, not only the next one.
- `/forgekit:factory run <job-id>` no longer starts a job that waits for another one without asking.

## [0.1.0-beta.14] - 2026-12-24

### Changed

- Each agent uses the model and effort that fit its work. Architecture, specs, evaluation plans and the security, database
  schema and infrastructure reviews use Opus 5.6. Code generation and the other code reviews use Sonnet 5.6. Scaffolding,
  wiki pages, API docs, translations and the documentation review use Haiku 5.5. Reviews that include the Opus agents
  can cost more than before.
- Opus 5.6 and Sonnet 5.6 are not on every cloud platform yet, and Opus 5.6 has data retention requirements. Check both
  if you use a cloud provider or zero data retention.
- The header of `/forgekit:review-code` and `/forgekit:db-review` names every model that took part.

## [0.1.0-beta.13] - 2026-12-24

### Added

- The factory starts its dashboard before the first job of a session and opens it in your browser. A dashboard that
  already runs is used again. `/forgekit:factory dashboard` opens it at any time, and `/forgekit:factory dashboard stop`
  stops it. The factory reminds you to stop it when its work is done.
- Each running job in the dashboard shows what works on it now: the agent of its step, or the reviewers that are not done.
- The dashboard keeps an open job window current, and loads itself again after an update of the kit.

## [0.1.0-beta.12] - 2026-12-24

### Added

- The factory chooses a team by the intent of each job, and saves the reasons: `evals` for features that use a language
  model, `db-architecture` for how data access is organized, or any other reviewer that the job calls for.
- For a job that uses a language model, `eval-planner` writes an evaluation plan that is approved with the spec. The
  builder adds its dataset, evals and guardrails with the feature, and `eval-auditor` reviews them. Evals that call a
  model are never run by the factory.

### Changed

- Installing the factory also installs `eval-planner`, `eval-auditor` and `db-query-analyzer`.

## [0.1.0-beta.11] - 2026-12-24

### Changed

- **"Everything" and `--all` no longer install every rule.** They install the general rules and those that fit the
  project, and say what led to each. In a new repo, where no tech stack is found, the installer asks which rules you
  want. Without a terminal, or with `--yes`, it installs only the rules that do not depend on a stack. Rules you already
  have stay and are updated. To add another, use `--select rule:<name>`.
- Detection covers the folders of the project, such as the apps of a monorepo, and not only the top folder. It can now
  also suggest the rules `api-conventions`, `data-integrity` and `infra-cicd`.

## [0.1.0-beta.10] - 2026-12-24

### Removed

- The skills `debug-mode`, `devops-setup`, `fix-issue` and `refactor-code`, and the agents `devops-agent` and
  `refactor-agent` that only they used. Updating does not delete them from a project that has them: uninstall first for
  a clean set. For a bug or an issue, use `/forgekit:factory`, or `/task-planner` and then `/tdd`.

## [0.1.0-beta.9] - 2026-12-24

### Added

- `/forgekit:factory report` shows time, stops, tokens and who merged each job. It also lists reverts and possible fixes
  on the main branch within 28 days of the merge. Tokens need the `token-usage-tracker` hook.
- A dev container for factory jobs, if you want one. `init` asks once. Without it, jobs run on your machine as before.
- The hook `factory-approval-guard`, installed with the factory, asks you to confirm before a job is approved or the
  settings of the factory change.
- The factory can start your application (`configure --start`), so that the final approver can try it.

### Changed

- **The factory no longer merges every approved job by itself.** You merge the pull request when the change is risky:
  migrations, access control, secrets, billing, CI, dependencies, `.claude/`, deleted tests or more than 500 lines of
  source code. You also merge it when neither your test command nor a check on GitHub passed. Set `autoMerge` to `never`
  in `docs/factory/project.json` to merge everything yourself.
- An unclear criterion in a spec, or a defect found at the final approval, goes back to the agent that can fix it, twice
  at most. Before, the job stopped for you.
- When the review rounds run out, a fresh builder gets one more round before the job stops.
- The final approver writes its own scenarios before it reads the code, and tries them on the change.
- The security review can no longer be left out when code or configuration changed.

### Fixed

- After a failed merge, the approval of the earlier attempt could count for the new one if the next approver wrote nothing.

## [0.1.0-beta.8] - 2026-12-24

### Changed

- `/forgekit:factory` merges every job through a pull request on GitHub, no longer directly into your local main branch.
  It pushes the job branch, opens the pull request, waits for its checks and merges it. Failed checks go back to the
  builder. If GitHub requires a review first, the job waits in the new stage `Pull request`.
- The factory now needs a GitHub repository and a signed-in `gh`. **Run `/forgekit:factory init` again in existing
  projects:** it asks once whether the factory may push, open and merge pull requests. Until then, approved jobs stop.
- Factory jobs start from the main branch on GitHub, and your checkout is never changed. Push your own commits first,
  and pull to get what was merged.
- Reworking a job that has a pull request uses a new branch. The earlier pull request stays open for you to close.

## [0.1.0-beta.7] - 2026-12-23

### Added

- `/forgekit:security-assessment [quick|standard|deep] [path or diff range]`: an evidence-based security assessment
  with a threat model, verified findings, control statuses and a release recommendation. It changes no code. The report
  goes to `docs/reviews/`, and the data used to compare runs to `security-reports/<date>/`.

## [0.1.0-beta.6] - 2026-12-23

### Changed

- In the factory, a new `spec-writer` agent writes the spec. The `architect` still checks the spec and approves the merge.
- The factory splits a large feature into several jobs with their order, as it already did for a product. A bug is
  always one job. The backlog line of a split feature is ticked when all its jobs are merged.
- After it splits work into jobs, the factory runs up to 3 jobs that do not depend on each other at the same time,
  in one session. Before, it ran them one after another.

## [0.1.0-beta.5] - 2026-12-23

### Changed

- The review agents take a short request, such as which worktree, branch or paths to review. They find the files
  themselves and read step by step, only what the review needs. The skills no longer send them file lists and diffs.
- Every review agent returns the same report: a verdict, counts by severity, and one line per finding.
  `/forgekit:review-code`, `/forgekit:db-review`, `/forgekit:clean-code-audit` and the factory all read it the same way.
- All reviews request changes from `HIGH` up. In `/forgekit:review-code`, `MEDIUM` findings are listed but no longer
  request changes.
- A broken convention blocks a review or a factory job only when the project's `CLAUDE.md` states it. Breaking a rule in
  `.claude/rules/` is reported as `MEDIUM` or `LOW`, unless it causes a defect.
- `/forgekit:clean-code-audit` gives each finding a severity and shows a result. If you post it to a pull request with
  a `HIGH` or `CRITICAL` finding, it also requests changes there.
- The test coverage reviewer also reports changed logic when the change has no test files. Before, it skipped such a change.
- `/forgekit:db-review` looks for structural query problems around the models a change touches, not in the whole project.
- `/forgekit:review-code` also starts the database schema reviewer when a schema, migration or model file changed.
- `/forgekit:db-review` merges findings that several agents report, as `/forgekit:review-code` does. Serious problems
  that an agent saw outside its own area are listed under `Not rated` when no other agent reported them.
- The infrastructure reviewer checks containers, Kubernetes and script injection in GitHub Actions. It no longer reports
  `pull_request_target` on its own, only when the workflow runs code or text from a pull request.
- The database reviewers accept migrations without a down script where the tool has none, and check for foreign keys that
  lock large tables and for missing indexes on filtered columns.
- A review agent that fails twice makes the result `INCOMPLETE`, so it is never mistaken for a pass.

### Fixed

- The database query reviewer no longer skips queries in files whose names do not suggest them.
- Reviewing a branch that is already pushed compares it with the default branch. Before, it was compared with its own
  remote copy, so nothing was left to review.
- Review agents look up the line of each finding in the file. Before, they could report a line of the diff output.
- Branch reviews leave out changes made on the base branch after yours was created.

## [0.1.0-beta.4] - 2026-12-23

### Changed

- `security-scan` blocks a write that adds a hardcoded secret, where it only warned before. Test files, values
  without a digit and secrets already in the file still get a warning, as do other unsafe patterns.

### Fixed

- `security-scan` checks the content of files written with the `Write` tool.

## [0.1.0-beta.3] - 2026-12-22

### Added

- `/forgekit:factory`: takes a feature request, a bug report or a product brief to tested, reviewed code that is
  merged locally, in a worktree of its own. It runs only the reviewers a change needs, stops for you when a decision
  is yours, resumes after an interruption, and works from several sessions at once.
- A local dashboard for the factory: every job by stage, and which reviews passed, asked for changes or were skipped.

### Changed

- `architect`, `code-gen-agent` and the review agents can also work for the factory. Used by their own skills, they
  behave as before.
- `validate-memory-write` also lets an agent write its own report into a factory job folder.
- `prd-to-tasks` reads its slice rules from `skills/shared/vertical-slices.md`.

## [0.1.0-beta.2] - 2026-12-21

### Added

- The installer git-ignores backups, logs and `settings.local.json` in `.claude/.gitignore`.

## [0.1.0-beta.1] - 2026-12-21

### Added

- `claude-forgekit` installer: install everything or a custom selection into a project's `.claude/` folder,
  with dependencies resolved from `manifest.json`.
- Dry run, protection for files you already have or have edited, backups with `--force`, and uninstall.

### Changed

- Custom install asks about skills, commands, agents, rules and hooks in separate steps, with required and
  already installed items preselected.
- Unticking an installed hook in Custom install removes its `settings.json` entry and its unedited script.

### Fixed

- The memory write guard now runs when the project path contains spaces.
- Uninstall and unticking a hook keep its script when an entry you added still runs it.
- An edited hook script that is kept stays tracked for later installs and uninstall.
- A failed install or uninstall restores files one at a time and names any it could not restore.
- `uninstall` and `list` reject `--all`, `--select` and `--force` instead of ignoring them.
- Updating changes a hook's matcher and timeout in `settings.json` if you have not edited them.
- A lock file without `files` is reported as unexpected content.
- A `settings.json` you create after the installer deleted its own is no longer removed.
