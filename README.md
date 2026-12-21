# claude-forgekit

A toolkit of skills, agents, commands, rules and hooks for [Claude Code](https://claude.com/claude-code). It turns engineering standards into workflows that the assistant follows, with guardrails that run automatically.

It is plain Markdown and Node.js, with no build step. This is a personal, experimental project: expect changes. See [License](#license).

**Contents:** [Install](#1-before-you-start) · [Use](#4-use-the-kit) · [Update and remove](#6-update-or-remove) · [Troubleshooting](#7-troubleshooting) · [Contribute](#contributing)

## 1. Before you start

| You need                    | For                                  |
| --------------------------- | ------------------------------------ |
| Claude Code                 | Running the kit                      |
| Node.js 22.12 or later      | The installer (hooks need 18+)       |
| Git                         | Installing from GitHub               |
| GitHub CLI (`gh`), optional | Pull request and issue workflows     |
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

- **Everything (recommended):** all components.
- **Custom install:** pick from a list. Use the arrow keys to move, Space to select and Enter to confirm. Rules that match your project are preselected, and anything a component needs is added for you.

**Step 5.** Read the list of files and hooks, then confirm. Hooks are commands that Claude Code runs on your machine.

> `npx` may ask before downloading the package. It may also reuse a cached copy. To get a specific version, add a tag or commit: `npx github:sumedh908/claude-forgekit#<tag-or-commit>`.

### Install without prompts

For scripts and CI, say what to install and confirm with `--yes`:

```bash
npx github:sumedh908/claude-forgekit --all --yes
npx github:sumedh908/claude-forgekit --select review-code,tdd --yes
```

### Options

| Command or option | Effect                                                   |
| ----------------- | -------------------------------------------------------- |
| `list`            | List the components and their names                      |
| `--all`           | Install everything                                       |
| `--select a,b`    | Install these components and what they need              |
| `--dry-run`       | Show what would change                                   |
| `--yes`           | Skip the confirmation (required without a terminal)      |
| `--force`         | Overwrite differing files, after backing them up         |
| `--dir <path>`    | Install into another folder                              |
| `uninstall`       | Remove what was installed                                |
| `--help`          | Show the usage text                                      |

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

**Step 2.** Commit `.claude/` to share the kit with your team. Leave out the local files by adding these to `.gitignore`:

```gitignore
.claude/forgekit-backup/
.claude/logs/
.claude/settings.local.json
```

**Step 3.** Start a new Claude Code session in the project, type `/` and check that the kit's commands, such as `/review-code`, are listed.

## 4. Use the kit

Type the command in a Claude Code session. A typical feature goes like this:

| Step                  | Command                                  | Result                           |
| --------------------- | ---------------------------------------- | -------------------------------- |
| 1. Define it          | `/brainstorm <idea>`                     | A requirements document          |
| 2. Plan it            | `/task-planner <requirements or idea>`   | A plan in `docs/plans/`          |
| 3. Build it           | `/code-gen <plan path>` or `/tdd <plan path>` | Code and tests              |
| 4. Review it          | `/review-code` (`/review-code lite` for bugs only) | Findings by severity   |
| 5. Open the PR        | `/pull-request`                          | A commit, push and pull request  |
| 6. Answer the review  | `/address-pr-comments <PR number>`       | Fixes for the review comments    |

Other common tasks:

| Task                          | Command                        |
| ----------------------------- | ------------------------------ |
| Fix a tracked issue           | `/fix-issue <id or description>` |
| Debug a failure               | `/debug-mode`                  |
| Understand code               | `/explain-code <file or name>` |
| Get an overview of a codebase | `/codebase-onboarding`         |
| Review database changes       | `/db-review`                   |
| Check dependencies            | `/dependency-audit`            |
| See token use                 | `/token-usage`                 |

Some skills need extra tools. `jira-story-to-tasks`, for example, uses the Atlassian and Figma MCP servers for Jira stories and Figma prototypes.

Rules need no command: Claude Code applies them when it works on files they match.

## 5. Hooks

Hooks run on their own once installed. `lint-on-save` and `typecheck` run your project's own tools.

| Hook                        | Event                     | Purpose                                             |
| --------------------------- | ------------------------- | --------------------------------------------------- |
| `security-scan.mjs`         | PreToolUse (Write, Edit)  | Warn about secrets and unsafe code patterns         |
| `branch-protection.sh`      | PreToolUse (Bash)         | Block destructive Git commands; needs a POSIX shell |
| `lint-on-save.mjs`          | PostToolUse (Write, Edit) | Lint and format                                     |
| `typecheck.mjs`             | PostToolUse (Write, Edit) | Typecheck                                           |
| `token-usage-tracker.mjs`   | PostToolUse (Agent)       | Log estimated token use                             |
| `validate-memory-write.mjs` | PreToolUse (agent level)  | Limit where reviewer agents can write               |

To turn a hook off, delete its entry from `.claude/settings.json`. Running the installer again with that hook selected adds it back.

> **Limitation:** do not rely on `security-scan` to stop secrets. It only warns, and it does not check the new content of files written with the `Write` tool.

The search hooks are not included yet, because the indexer and setup scripts they need are not in this repository.

## 6. Update or remove

### Update

Run the installer again with the same choice. Files you have not edited are updated. Files you have edited are reported and skipped, along with anything that needs them.

```bash
npx github:sumedh908/claude-forgekit#<tag-or-commit> --all
```

To replace your edits with the kit's version, add `--force`. Your copies are saved in `.claude/forgekit-backup/`. Updating does not remove components that were dropped from your selection or from the kit; uninstall first for a clean set.

### Remove

```bash
npx github:sumedh908/claude-forgekit uninstall
```

This removes the unedited files and the hook entries that the installer added. Edited files, backups and logs stay.

## 7. Troubleshooting

| Message or symptom                        | What to do                                                              |
| ----------------------------------------- | ----------------------------------------------------------------------- |
| `SKIP ... exists and differs`             | You have your own file there. Keep it, or rerun with `--force`          |
| `.claude/settings.json is not valid JSON` | Fix the file, then rerun. Nothing was changed                           |
| `Refusing to work through a link`         | A folder under `.claude/` is a symlink or junction. Replace it with a real folder |
| `Without a terminal, pass --all or --select` | Add one of them, and `--yes`                                         |
| `Run this inside a project, not in your home folder` | `cd` into a project, or use `--dir`                          |
| Commands do not appear                    | Start a new Claude Code session in the project root                     |
| `branch-protection` does not run          | Check that `bash` is on your `PATH`                                     |

## Contributing

### Repository layout

| Path                            | Contents                                                     |
| ------------------------------- | ------------------------------------------------------------ |
| [`base/`](base/)                | The kit: `skills/`, `agents/`, `commands/`, `hooks/`, `rules/claude/` |
| [`manifest.json`](manifest.json) | Every component, what it requires, and hook registrations   |
| `bin/`, `src/`                  | The installer and its tests                                  |
| [`docs/`](docs/)                | The [backlog](docs/enhanced-kit-backlog.md)                  |
| `factory/`, `.claude/`          | Tooling used to build this repository                        |

### Set up and test

```bash
git clone https://github.com/sumedh908/claude-forgekit.git
cd claude-forgekit
npm ci --ignore-scripts
npm test
```

### Add or change a component

1. Add or edit the files under `base/`. Read [`CLAUDE.md`](CLAUDE.md) for the conventions.
2. For a new component, add it to [`manifest.json`](manifest.json) under `<type>:<name>`, with its `path` relative to `base/`:

   ```json
   "skill:my-skill": { "path": "skills/my-skill", "requires": ["agent:my-agent"] }
   ```

   Use `requires` for what it cannot work without, and `recommends` for optional companions. A hook that goes into `settings.json` also needs `register` (`event`, `matcher`, `timeout` in seconds) and a `description`.
3. Do not reuse the name of a built-in Claude Code command, skill or agent.
4. Run `npm test`. It fails if a file is missing from the manifest.
5. Try it in a throwaway project:

   ```bash
   node bin/forgekit.mjs --dir /path/to/scratch-project
   ```

### Release

Share a version by tagging a commit and giving users `#<tag>`. Publishing to npm is turned off (`"private": true`) until the license of the source material is recorded in [`NOTICE`](NOTICE). Note that pushing a `v*` tag starts the [release workflow](.github/workflows/release.yml), which fails while publishing is off, so use another tag name until then.

## Roadmap

Planned work is tracked in [`docs/enhanced-kit-backlog.md`](docs/enhanced-kit-backlog.md).

## License

This is a personal, experimental project, free to use and provided as is, without warranty.

The original work here is under the [MIT License](LICENSE). The kit in `base/` started from another project whose license is not yet recorded, and the MIT License does not cover that material. See [`NOTICE`](NOTICE).
