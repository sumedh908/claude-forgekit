# Contributing

This is a personal, experimental project, free to use and open to contributions. There is no promised response time.

## Repository layout

| Path                             | Contents                                                               |
| -------------------------------- | ---------------------------------------------------------------------- |
| [`base/`](base/)                 | The kit: `skills/`, `agents/`, `commands/`, `hooks/`, `rules/claude/`  |
| [`manifest.json`](manifest.json) | Every component, what it requires, and hook registrations              |
| `bin/`, `src/`                   | The installer and its tests                                            |
| [`sandbox/`](sandbox/README.md)  | Test project with planted defects, to try the kit with real runs       |
| [`docs/`](docs/)                 | The [backlog](docs/enhanced-kit-backlog.md)                            |
| `.claude/`                       | Rules and skills for work on this repository itself                    |

## Set up and test

You need Node.js 22.12 or later.

```bash
git clone https://github.com/sumedh908/claude-forgekit.git
cd claude-forgekit
npm ci --ignore-scripts
npm test
```

## Add or change a component

1. Add or edit the files under `base/`. Read [`CLAUDE.md`](CLAUDE.md) for the conventions.
2. For a new component, add it to [`manifest.json`](manifest.json) under `<type>:<name>`, with its `path` relative to `base/`:

   ```json
   "skill:my-skill": { "path": "skills/my-skill", "requires": ["agent:my-agent"] }
   ```

   Use `requires` for what it cannot work without, and `recommends` for optional companions. A hook that goes into `settings.json` also needs `register` (`event`, `matcher`, `timeout` in seconds) and a `description`.
3. Do not reuse the name of a built-in Claude Code command, skill or agent.
4. Run `npm test`. It fails if a file is missing from the manifest.
5. Try it in the [sandbox](sandbox/README.md), a throwaway project with planted defects:

   ```bash
   node sandbox/sandbox.mjs create
   ```

## Before you open a pull request

- Run `npm test`.
- If you changed hooks, also run the hook tests from `base/`:

  ```bash
  node --test hooks/*.test.mjs hooks/lib/*.test.mjs
  ```

  Some need optional search dependencies and fail without them. Compare the results before and after your change, and add no new failures.
- Go through [With every change](#with-every-change).

## With every change

Do these in the same change, not as a follow-up.

1. **Version.** If the change affects what users install or run (`base/`, `bin/`, `src/`, `manifest.json` or runtime dependencies), raise the version once per pull request:

   ```bash
   npm version prerelease --preid beta --no-git-tag-version
   ```

   This updates `package.json` and `package-lock.json` without committing or tagging. Outside a beta, use `patch`, `minor` or `major` instead of `prerelease --preid beta`, following [Semantic Versioning](https://semver.org/). Changes only to docs, tests or CI keep the version.
2. **Changelog.** For a new version, add `## [<version>] - <YYYY-MM-DD>` to [`CHANGELOG.md`](CHANGELOG.md), below `[Unreleased]`, and list the changes under `Added`, `Changed`, `Fixed` or `Removed`. Move any waiting `[Unreleased]` entries into it.
3. **Manifest.** Add, rename or remove the entry in [`manifest.json`](manifest.json) when a component under `base/` changes that way.
4. **Docs.** Update [`README.md`](README.md) when a command, option, hook, requirement or component name that it mentions changes.
5. **Tests.** Add or update the tests next to the code you changed.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <imperative lowercase summary>`.

- Keep the subject to 100 characters or fewer, with no trailing period.
- Put a ticket or backlog ID, if there is one, last in parentheses.
- Make one logical change per commit.

| Part   | Values                                                                          |
| ------ | ------------------------------------------------------------------------------- |
| Types  | `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `ci`                        |
| Scopes | `skills`, `agents`, `commands`, `hooks`, `rules`, `installer`, `factory`        |

Examples:

```text
feat(installer): add npx installer with manifest-driven install and uninstall
fix(hooks): never delete files outside the token usage pending markers (C1)
```

## Release

Share a version by tagging a commit and giving users `#<tag>`. The package is distributed from GitHub, so publishing to npm is turned off (`"private": true`). Note that pushing a `v*` tag starts the [release workflow](.github/workflows/release.yml), which fails while publishing is off, so use another tag name until then.

## Bugs, ideas and conduct

Open a GitHub issue, with steps to reproduce for a bug. Report security problems as described in [`SECURITY.md`](SECURITY.md). Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

By contributing you agree that your work is licensed under the [MIT License](LICENSE).
