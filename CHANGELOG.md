# Changelog

## [Unreleased]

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
