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

Lines that share the same `agentId` describe the same agent call. Keep only the last of them and drop the earlier ones. This replaces a background agent's launch estimate with its real usage once that has been recorded. Lines without `agentId` are always kept.

Normalize each entry before grouping. Missing or non-numeric values count as 0:

- **source** — `source` if it is `usage` or `estimate`; otherwise `estimate`. Lines written before real counts were tracked have no `source` and are estimates.
- **input** — `input`, or `inputEst` when `input` is absent
- **output** — `output`, or `outputEst` when `output` is absent
- **cache** — `cacheCreate` + `cacheRead`
- **total** — `total`, or `totalEst` when `total` is absent
- **partial** — true when `scope` is `last-request` (real counts for the agent's last API request only, so the run used more)
- **pending background** — true when `background` is `true` and the source is `estimate` (a background agent whose real usage is not recorded yet: only its prompt is estimated)

Group entries by the `skill` field. For each group compute:

- **Agents** — number of entries in the group
- **Input**, **Output**, **Cache**, **Total** — sums of the normalized values
- **Estimated** — true if any entry in the group has source `estimate`
- **Estimate-only** — true if every entry in the group has source `estimate`

Sort the groups by Total descending.

**If every entry has source `usage`**, show exact numbers with thousands separators (for example `12,345`) and no `~`:

```
## Token Usage — This Session

| Skill | Agents | Input | Output | Cache | Total |
|-------|--------|-------|--------|-------|-------|
| ...   | N      | 1,234 | 5,678  | 9,012 | 15,924 |

**Session total:** 15,924 tokens (input 1,234 · output 5,678 · cache 9,012)
```

**If any entry has source `estimate`**, use the same table with these rules:

- Groups where Estimated is false keep exact numbers.
- In groups where Estimated is true, write Input, Output and Total as `~Xk` (one decimal) or `~N` under 1 000, followed by `*`.
- Cache is `-` for groups where Estimate-only is true, because estimates do not measure cache. For other estimated groups, write the exact cache sum followed by `*`.
- Agents is always a plain count, with no `~` or `*`.
- The session total uses `≈` instead of `~` and the `Xk` form. It keeps the breakdown.

For example:

```
## Token Usage — This Session

| Skill  | Agents | Input  | Output | Cache  | Total   |
|--------|--------|--------|--------|--------|---------|
| review | 2      | 1,204  | 7,050  | 10,032 | 18,286  |
| search | 3      | ~1.2k* | ~410*  | -      | ~1.6k*  |

**Session total:** ≈19.9k tokens (input ≈2.4k · output ≈7.5k · cache 10.0k)
```

Then append this footnote, where N is the number of `estimate` entries and M the number of all entries (both counted after dropping superseded lines):

```
> \* Includes character-based estimates (chars ÷ 4) for N of M agent calls. Estimates are not suitable for billing reconciliation.
```

If any entry is partial, append:

```
> N agent call(s) report usage for their last API request only, so their real use is higher.
```

If any entry is pending background, append:

```
> N background agent call(s): only the prompt is estimated. Real usage is normally recorded by the first Agent call after each one finishes; agents whose transcript cannot be read stay estimates.
```

If any lines were skipped due to parse errors, append:

```
> N line(s) skipped due to parse errors.
```

If the hook file `.claude/hooks/token-usage-tracker.mjs` does not exist in the project, also append:

```
> Token tracker hook not installed. Copy `token-usage-tracker.mjs` into `.claude/hooks/` and register it in `.claude/settings.json` as a `PostToolUse` hook with matcher `Agent` and command `node ${CLAUDE_PROJECT_DIR}/.claude/hooks/token-usage-tracker.mjs`.
```
