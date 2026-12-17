---
description: Show token usage ranked by skill for this session
model: claude-haiku-5-5
---

Read `.claude/logs/token-usage.jsonl` in the current project directory.

**If the file does not exist**, output exactly:

```
No token usage recorded for this session. Run any skill to start tracking.
```

and stop.

**If the file exists**, read every line. Parse each line as JSON. Skip lines that fail to parse — count them. Keep every other line, whatever its format.

Normalize each entry before grouping. Missing or non-numeric values count as 0:

- **source** — `source` if it is `usage` or `estimate`; otherwise `estimate`. Lines written before real counts were tracked have no `source` and are estimates.
- **input** — `input`, or `inputEst` when `input` is absent
- **output** — `output`, or `outputEst` when `output` is absent
- **cache** — `cacheCreate` + `cacheRead`
- **total** — `total`, or `totalEst` when `total` is absent

Group entries by the `skill` field. For each group compute:

- **Agents** — number of entries in the group
- **Input**, **Output**, **Cache**, **Total** — sums of the normalized values
- **Estimated** — true if any entry in the group has source `estimate`

Sort the groups by Total descending.

**If every entry has source `usage`**, show exact numbers with thousands separators (for example `12,345`) and no `~`:

```
## Token Usage — This Session

| Skill | Agents | Input | Output | Cache | Total |
|-------|--------|-------|--------|-------|-------|
| ...   | N      | 1,234 | 5,678  | 9,012 | 15,924 |

**Session total:** 15,924 tokens (input 1,234 · output 5,678 · cache 9,012)
```

**If any entry has source `estimate`**, use the same table and add a trailing `*` to each figure from a group where Estimated is true (for example `~2.4k*`). Format those figures as `~Xk` (one decimal) or `~N` under 1 000. Keep exact numbers for groups with only `usage` entries. Mark the session total with `~` and then append:

```
> \* Includes character-based estimates (chars ÷ 4) for N of M agent calls. Estimates are not suitable for billing reconciliation.
```

where N is the number of `estimate` entries and M the number of all entries.

If any lines were skipped due to parse errors, append:

```
> N line(s) skipped due to parse errors.
```

If the hook file `.claude/hooks/token-usage-tracker.mjs` does not exist in the project, also append:

```
> Token tracker hook not installed. Copy `token-usage-tracker.mjs` into `.claude/hooks/` and register it in `.claude/settings.json` as a `PostToolUse` hook with matcher `Agent` and command `node ${CLAUDE_PROJECT_DIR}/.claude/hooks/token-usage-tracker.mjs`.
```
