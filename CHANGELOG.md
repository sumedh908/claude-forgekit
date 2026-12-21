# Changelog

## [Unreleased]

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
