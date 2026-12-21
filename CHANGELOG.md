# Changelog

## [Unreleased]

### Added

- `claude-forgekit` installer: install everything or a custom selection into a project's `.claude/` folder,
  with dependencies resolved from `manifest.json`.
- Dry run, protection for files you already have or have edited, backups with `--force`, and uninstall.

### Fixed

- The memory write guard now runs when the project path contains spaces.
