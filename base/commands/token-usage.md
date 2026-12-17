---
description: Show estimated token usage ranked by skill for this session
model: claude-haiku-5-5
---

Read `.claude/logs/token-usage.jsonl` in the current project directory.

**If the file does not exist**, output exactly:

```
No token usage recorded for this session. Run any skill to start tracking.
```

and stop.

**If the file exists**, read every line. Parse each line as JSON. Skip lines that fail to parse — count them.

Group valid entries by the `skill` field. For each group compute:

- **Agents** — number of entries in the group
- **Est. Input** — sum of `inputEst` across the group
- **Est. Output** — sum of `outputEst` across the group
- **Est. Total** — sum of `totalEst` across the group

Output a markdown table sorted by Est. Total descending. Format token counts as `~Xk` (one decimal, e.g. `~2.4k`) or `~N` when under 1 000:

```
## Token Usage — This Session (estimated)

| Skill | Agents | Est. Input | Est. Output | Est. Total |
|-------|--------|-----------|------------|-----------|
| ...   | N      | ~Xk       | ~Yk        | ~Zk       |

**Session total:** ~Xk tokens estimated

> Counts are character-based estimates (chars ÷ 4). Not suitable for billing reconciliation.
```

If any lines were skipped due to parse errors, append:

```
> N line(s) skipped due to parse errors.
```

If the hook file `.claude/hooks/token-usage-tracker.mjs` does not exist in the project, also append:

```
> Token tracker hook not installed. Copy `token-usage-tracker.mjs` into `.claude/hooks/` and register it in `.claude/settings.json` as a `PostToolUse` hook with matcher `Agent` and command `node ${CLAUDE_PROJECT_DIR}/.claude/hooks/token-usage-tracker.mjs`.
```
