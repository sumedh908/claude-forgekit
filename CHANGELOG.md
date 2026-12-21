# Changelog

## [Unreleased]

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
