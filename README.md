# claude-forgekit

A toolkit of skills, agents, commands, rules and hooks for [Claude Code](https://claude.com/claude-code). It turns engineering standards into workflows that the assistant follows, with guardrails that run automatically. Run a whole job with the [software factory](#the-software-factory), or use each skill on its own.

It is plain Markdown and Node.js, with no build step. This is a personal, experimental project: expect changes. See [License](#license).

**Contents:** [Factory](#the-software-factory) · [Install](#1-before-you-start) · [Use](#4-use-the-kit) · [Update and remove](#6-update-or-remove) · [Troubleshooting](#7-troubleshooting) · [Contribute](#contributing)

## The software factory

**Give it a request. Get back tested, reviewed code in a pull request. Low-risk changes merge by themselves, and you decide on the rest.** It works for a feature, a bug report or a brief for a new product.

```mermaid
flowchart LR
    A([Request]) --> B[Spec]
    B --> C{Spec check}
    C --> D[Build and test]
    D --> E[Reviews]
    E -- changes needed --> D
    E -- passed --> F{Final approval}
    F -- approved --> P[Pull request and checks]
    C -- not good enough --> B
    F -- not good enough --> D
    P -- failed --> D
    P -- passed, low risk --> G([Merged])
    P -- risky or untested --> M([You merge])
    C -. unclear .-> H([You decide])
    F -. your call .-> H
```

- **It checks its own work.** New agents, not the ones that did the work, check the spec, review the code and approve the merge.
- **You merge what is risky.** Migrations, access control, secrets, billing, CI, dependencies, deleted tests and large changes wait for you at their pull request. So does a change that no test or check has covered. A script decides this, not an agent.
- **It fixes its own mistakes.** A weak spec or a faulty change goes back to the agent that made it, a limited number of times, before it reaches you.
- **Only the reviews you need.** Specialist reviewers cover areas such as security, tests, performance and databases. The factory picks them by what you want to achieve and by the files that changed, and skips the rest.
- **AI features get evals.** When a job builds on a language model, the factory plans how to check its answers, builds the dataset, evals and guardrails with the feature, and reviews them. It never runs evals that call a paid model: you do that with the command it leaves you.
- **It asks instead of guessing.** An unclear request stops with a question before any code is written.
- **Every change is tracked.** Each job is merged through its own pull request, with its description and checks. Nothing is pushed until you allow it once, in `init`.
- **Main stays safe.** Each job has its own Git worktree, and is tested together with the latest main before it is merged. The factory never bypasses the rules of your repository.
- **Splits large work.** A product or a large feature becomes several jobs in order. Up to three run at the same time, if they do not depend on each other and do not change the same files.
- **Run several jobs, or stop and resume.** Start more sessions for unrelated work, and continue an interrupted job in a new session.
- **Work as a team.** If you allow it, the state is shared through a branch of your repository. Teammates see every job, and can continue one from where it stopped.
- **See it happen.** A local dashboard shows every job and which reviews passed, failed or were skipped.

After you [install](#2-install) the kit, start a Claude Code session in your project:

```text
/forgekit:factory init
/forgekit:factory Add a CSV export to the orders page
```

See [Run the factory](#run-the-factory) for all commands, permissions and cost.

**Prefer to stay in control of each step?** Every other skill works without the factory. Several use the same agents: `/review-code`, for example, runs the same reviewers on your own changes. See [Use the skills on their own](#use-the-skills-on-their-own).

## 1. Before you start

| You need                    | For                                                    |
| --------------------------- | ------------------------------------------------------ |
| Claude Code                 | Running the kit                                        |
| Node.js 22.12 or later      | The installer (hooks need 18+)                         |
| Git                         | Installing from GitHub                                 |
| GitHub CLI (`gh`), optional | The factory, and pull request and issue workflows      |
| Bash, optional              | The `branch-protection` hook. On Windows, use Git Bash |

You do not need an npm account. The package is not published to npm; `npx` fetches it from GitHub.

## 2. Install

**Step 1.** Go to the root of the project you want to set up. Commit or stash your work first, so that the changes are easy to review.

```bash
cd /path/to/your/project
```

**Step 2.** Preview what would be written. Nothing changes.

```bash
npx github:sumedh908/claude-forgekit --all --dry-run
```

**Step 3.** Run the installer.

```bash
npx github:sumedh908/claude-forgekit
```

**Step 4.** Choose one of the two options:

- **Everything (recommended):** all components, with only the [rules that fit your project](#which-rules-are-installed).
- **Custom install:** pick skills, commands, agents, rules and hooks, one step each. Use the arrow keys to move, Space to select and Enter to confirm. Already ticked: rules that match your project, what you installed before, and anything your earlier picks need. What a component needs is installed even if you untick it.

**Step 5.** Read the list of files and hooks, then confirm. Hooks are commands that Claude Code runs on your machine.

> `npx` may ask before downloading the package. It may also reuse a cached copy. To get a specific version, add a tag or commit: `npx github:sumedh908/claude-forgekit#<tag-or-commit>`.

### Which rules are installed

`Everything` and `--all` look at the files, folders and `package.json` dependencies of your project, and install the rules that match, plus five general ones: `clean-code`, `documentation`, `performance`, `security` and `testing`. The installer lists each rule with what led to it.

- **In a new repo**, where no tech stack is found, it asks which rules you want. Without a terminal, or with `--yes`, it does not ask, and leaves the stack rules out.
- **To add a rule** later, name it: `--select rule:python`. The names are in `list`.
- **Not scanned:** links, folders that start with a dot, and dependencies and build output such as `node_modules` and `dist`.

### Install without prompts

For scripts and CI, say what to install and confirm with `--yes`:

```bash
npx github:sumedh908/claude-forgekit --all --yes
npx github:sumedh908/claude-forgekit --select review-code,tdd --yes
```

### Options

| Command or option | Effect                                                          |
| ----------------- | --------------------------------------------------------------- |
| `list`            | List the components and their names                             |
| `--all`           | Install everything, with the rules that fit (install only)      |
| `--select a,b`    | Install these components and what they need (install only)      |
| `--dry-run`       | Show what would change                                          |
| `--yes`           | Skip the confirmation (required without a terminal)             |
| `--force`         | Overwrite differing files, after backing them up (install only) |
| `--dir <path>`    | Install into another folder                                     |
| `uninstall`       | Remove what was installed                                       |
| `--help`          | Show the usage text                                             |

If a short name matches more than one component, use the full name, such as `skill:review-code`.

## 3. Check the result

**Step 1.** Review the changes with `git status`. The installer writes only inside `.claude/`:

| Path                                        | Contents                                          |
| ------------------------------------------- | ------------------------------------------------- |
| `skills/`, `agents/`, `commands/`, `rules/` | The components                                    |
| `hooks/`                                    | Hook scripts                                      |
| `settings.json`                             | Hook registrations, added next to your settings   |
| `forgekit-lock.json`                        | What was installed. Do not edit it                |
| `forgekit-backup/`                          | Copies of anything that was overwritten or merged |
| `.gitignore`                                | Keeps the local files out of Git                  |

**Step 2.** Commit `.claude/` to share the kit with your team. The installer keeps the local files out of the commit: it lists `forgekit-backup/`, `logs/` and `settings.local.json` in `.claude/.gitignore`. If you already have that file, only the missing lines are added.

**Step 3.** Start a new Claude Code session in the project, type `/` and check that the kit's commands, such as `/review-code`, are listed.

## 4. Use the kit

Type the commands in a Claude Code session. There are two ways to work, and you can mix them in one project:

| You want to                                              | Use                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| Hand over a whole job and decide only when asked         | [The factory](#run-the-factory)                              |
| Do one step, or guide and check each step yourself       | [The skills on their own](#use-the-skills-on-their-own)      |

For example, write the requirements with `/brainstorm`, then give the document to the factory: `/forgekit:factory <document path>`.

### Run the factory

What it does is described in [The software factory](#the-software-factory).

| Command                                      | Effect                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| `/forgekit:factory init`                     | Set up the project and allow pull requests. Run this once, first                 |
| `/forgekit:factory <text or document path>`  | Start a job for a feature, a bug or a new product. Add `--signoff` to approve the spec yourself |
| `/forgekit:factory next`                     | Work through the queued jobs and the items in `docs/factory/backlog.md`, up to 3 at a time |
| `/forgekit:factory run <job-id>`             | Continue a job, for example after you closed the session                         |
| `/forgekit:factory resume`                   | Show what is done, running and pending, then continue. Use it in a new session or as a teammate |
| `/forgekit:factory handoff <job-id>`         | Give a running job back, so that another session or a teammate can continue it   |
| `/forgekit:factory report`                   | Show time, stops, tokens and who merged each job, with later reverts and possible fixes |
| `/forgekit:factory approve <job-id>`         | Accept a job that waits for you, and continue                                    |
| `/forgekit:factory rework <job-id> <note>`   | Start a job again from the main branch. The earlier attempt is kept              |
| `/forgekit:factory dashboard`                | Open the dashboard. Add `stop` to stop it                                        |

- **New products:** an architect designs the application first: parts, data, failures, security and operations, in `design.md`. The spec and its jobs follow from that, and the first job saves the design in your repository.
- **Reviews:** a critical or high finding sends the job back to the builder, for two rounds at most. A fresh builder then gets one more round.
- **Jobs at the same time:** at most 3 over all your sessions. Before a job is built, the files in its spec are compared with those of the jobs that are not merged yet. If both change the same file, the second waits in the queue until the first is merged. `run <job-id>` starts it anyway if you agree. In `docs/factory/project.json`, `"parallel": { "max": 3, "ignore": [] }` lowers the limit, for example if tests share a database, and lists files that must not make jobs wait, such as `CHANGELOG.md`.
- **Team:** `init` asks whether to share the state. The factory then keeps the board, specs and reviews on the branch `factory-state`, and pushes the branches of unfinished jobs. Everyone who can read the repository can read them, and everyone who can push can change them, so protect your main branch if a person's review must be certain. Teammates install the kit, run `init`, and then `resume`. See [Work as a team](base/skills/factory/team.md).
- **When it needs you**, the job stops as `needs-human` with the question. Your main branch is unchanged.
- **Pull requests:** the factory needs a GitHub repository that `gh` can push to. It pushes the branch of an approved job, opens a pull request, waits up to 30 minutes for the checks and merges it if it has a low risk and was tested. Failed checks go back to the builder.
- **Who merges:** `init` asks. With `"autoMerge": "never"` in `docs/factory/project.json` you merge everything, and the factory says what it would have merged: a good way to start, and a way to switch automatic merging off at any time. Add your own sensitive files and folders to `"risk": { "paths": [], "maxLines": 500 }`.
- **Approving** a job or changing the settings of the factory always asks you to confirm, so an agent cannot do it alone.
- **Container, optional:** `init` asks whether jobs run on your machine as usual, or in a [dev container](base/skills/factory/isolation.md) that keeps agents away from your other files and sign-ins.
- **When GitHub does not allow the merge yet**, for example because a review is required, the job waits at its pull request. Merge it yourself, or run the job again after the review.
- **Your checkout is never changed.** Jobs start from the main branch on GitHub, so push your own commits first, and pull to get what was merged.
- **Dashboard:** it starts and opens in your browser before the first job of a session, and updates by itself. Each running job shows the agent that works on it, and while it is planned, which steps are done. It is reachable from your machine only. Stop it with `/forgekit:factory dashboard stop` when you no longer need it. To run it without Claude Code, use `node .claude/skills/factory/scripts/serve.mjs`.
- **State** is in `docs/factory/`, also when it is shared, and the worktrees in `.worktrees/`. Both ignore themselves in Git. Tools that do not read `.gitignore` may need `.worktrees/` excluded. To copy ignored files such as `.env` into each worktree, list them in `.worktreeinclude`.
- **Permissions:** `init` offers to add the rules that let a job run without stopping to ask.
- **Cost:** each job runs several agents, about half of them on Opus. Setting `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` overrides the model of each role.

### Use the skills on their own

None of these need the factory or its `init`. A typical feature goes like this:

| Step                 | Command                                            | Result                          |
| -------------------- | -------------------------------------------------- | ------------------------------- |
| 1. Define it         | `/brainstorm <idea>`                               | A requirements document         |
| 2. Plan it           | `/task-planner <requirements or idea>`             | A plan in `docs/plans/`         |
| 3. Build it          | `/code-gen <plan path>` or `/tdd <plan path>`      | Code and tests                  |
| 4. Review it         | `/review-code` (`/review-code lite` for bugs only) | Findings by severity            |
| 5. Open the PR       | `/pull-request`                                    | A commit, push and pull request |
| 6. Answer the review | `/address-pr-comments <PR number>`                 | Fixes for the review comments   |

**Design a system.** The `architect` agent needs no command. Ask for it in any session, for example "Ask the architect to design the order service", "... whether we should split billing off" or "... to check docs/plans/orders.md". It covers monoliths, monorepos, microservices, serverless, queues, message brokers, data and LLM systems. It never changes code, and saves a design in `docs/architecture/` if you ask for a file.

Other common tasks:

| Task                          | Command                          |
| ----------------------------- | -------------------------------- |
| Plan a fix for a GitHub issue | `/task-planner <#id or URL>`     |
| Understand code               | `/explain-code <file or name>`   |
| Get an overview of a codebase | `/codebase-onboarding`           |
| Review database changes       | `/db-review`                     |
| Check dependencies            | `/dependency-audit`              |
| Assess security before release | `/security-assessment`          |
| See token use                 | `/token-usage`                   |

Some skills need extra tools. `jira-story-to-tasks`, for example, uses the Atlassian and Figma MCP servers for Jira stories and Figma prototypes.

Rules need no command: Claude Code applies them when it works on files they match.

## 5. Hooks

Hooks run on their own once installed. `lint-on-save` and `typecheck` run your project's own tools.

| Hook                        | Event                     | Purpose                                             |
| --------------------------- | ------------------------- | --------------------------------------------------- |
| `security-scan.mjs`         | PreToolUse (Write, Edit)  | Block new hardcoded secrets; warn about unsafe code |
| `branch-protection.sh`      | PreToolUse (Bash)         | Block destructive Git commands; needs a POSIX shell |
| `lint-on-save.mjs`          | PostToolUse (Write, Edit) | Lint and format                                     |
| `typecheck.mjs`             | PostToolUse (Write, Edit) | Typecheck                                           |
| `token-usage-tracker.mjs`   | PostToolUse (Agent)       | Log each agent run's token use (estimate fallback)  |
| `factory-approval-guard.mjs` | PreToolUse                | Ask you before a factory job is approved or its settings change |
| `validate-memory-write.mjs` | PreToolUse (agent level)  | Limit agents that review, plan or design to their memory and own documents |

To turn a hook off, run Custom install again and untick it: its entry leaves `.claude/settings.json` and its script is removed (an edited script is kept). A hook that an installed component needs stays. You can also delete the entry by hand. Running the installer again with that hook selected adds it back.

> **Limitation:** `security-scan` is a safety net, not a guarantee. It blocks quoted values with a digit that are assigned to names such as `api_key` or `password`. It only warns in test files, for values without a digit and for secrets already in the file. It does not check comments, very large files, files that are not source code (such as `.env`, JSON and YAML) or files written through the shell.

The search hooks are not included yet, because the indexer and setup scripts they need are not in this repository.

## 6. Update or remove

### Update

Run the installer again with the same choice. Files you have not edited are updated. Files you have edited are reported and skipped, along with anything that needs them.

```bash
npx github:sumedh908/claude-forgekit#<tag-or-commit> --all
```

To replace your edits with the kit's version, add `--force`. Your copies are saved in `.claude/forgekit-backup/`. Updating does not remove components that were dropped from your selection or from the kit, except hooks you untick in Custom install; uninstall first for a clean set. The same goes for rules that do not match your project: they stay, and are listed.

Updating also moves a hook's matcher and timeout in `settings.json` to the kit's values, unless you have changed them. Installs made by an earlier beta did not record those values, so entries that differ there are left alone.

### Remove

```bash
npx github:sumedh908/claude-forgekit uninstall
```

This removes the unedited files and the hook entries that the installer added. Edited files, backups and logs stay, with the `.claude/.gitignore` that hides them, as does any hook script that an entry you added to `settings.json` or `settings.local.json` still runs.

## 7. Troubleshooting

| Message or symptom                                   | What to do                                                                        |
| ---------------------------------------------------- | --------------------------------------------------------------------------------- |
| `SKIP ... exists and differs`                        | You have your own file there. Keep it, or rerun with `--force`                    |
| `.claude/settings.json is not valid JSON`            | Fix the file, then rerun. Nothing was changed                                     |
| `Refusing to work through a link`                    | A folder under `.claude/` is a symlink or junction. Replace it with a real folder |
| `Without a terminal, pass --all or --select`         | Add one of them, and `--yes`                                                      |
| `Run this inside a project, not in your home folder` | `cd` into a project, or use `--dir`                                               |
| Commands do not appear                               | Start a new Claude Code session in the project root                               |
| `branch-protection` does not run                     | Check that `bash` is on your `PATH`                                               |

## Contributing

- [Contributing](CONTRIBUTING.md): repository layout, tests, components, commits and releases
- [Security policy](SECURITY.md): how to report a vulnerability
- [Code of Conduct](CODE_OF_CONDUCT.md)

## Roadmap

Planned work is tracked in [`docs/enhanced-kit-backlog.md`](docs/enhanced-kit-backlog.md).

## License

This is a personal, experimental project, free to use and provided as is, without warranty.

It is released under the [MIT License](LICENSE).
