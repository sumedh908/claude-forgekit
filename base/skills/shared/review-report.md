# Review Report: how a skill briefs review agents and combines their reports

Shared by `review-code`, `db-review` and `clean-code-audit`. The agents follow [review-protocol.md](review-protocol.md), which defines the form of their reports.

## Brief the agents

Tell each agent in plain language what to review. It finds the files, the diff and the context itself, so never paste file lists, diffs, conventions or earlier findings. All agents of one run get the same prompt:

```
Review <what>. <Focus, only if the user gave one.>
PR: <url>                        (only for a pull request)
Prior review: <absolute path>    (only when PRIOR_REVIEW_FILE is set)
Protocol: <absolute path of ${CLAUDE_SKILL_DIR}/../shared/review-protocol.md>
```

| Source         | `<what>`                                                                           |
| -------------- | ---------------------------------------------------------------------------------- |
| Pull request   | `the pull request checked out at <WORKTREE_DIR> against <BASE_REF>`                 |
| Current branch | `the current branch in <absolute path of the repository> against <BASE_REF>`        |
| Uncommitted    | `the uncommitted changes in <absolute path of the repository>`                     |
| Paths          | `these paths in <absolute path of the repository>, in full: <paths or glob>`        |
| Project        | `the entire project in <absolute path of the repository>`                          |

## Check the replies

A valid reply has a line that is exactly `VERDICT: PASS` or `VERDICT: CHANGES`, followed by the rest of the report. Ignore a sentence before that line. For any other reply, an empty one or one that starts with `ERROR:`, run that agent once more and say what was wrong. If it fails again, show `failed` in its table row, name it below the table with its reason, and never count it as passed.

## Combine the reports

In this order:

1. The skill's header line. File and line counts come from the skill, not from the agents.
2. The severity table, one row per agent, filled from its `COUNTS` line:

   ```
   | Area     | CRITICAL | HIGH | MEDIUM | LOW |
   | -------- | -------- | ---- | ------ | --- |
   | Security | N        | N    | N      | N   |
   ```

   An agent that was not started, or whose report says `NOT APPLICABLE`, gets `—` in its row and no section.
3. The result, from the table:
   - `🚫 BLOCKED`: at least one `CRITICAL`
   - `⚠️ CHANGES REQUESTED`: no `CRITICAL`, at least one `HIGH`
   - `⚠️ INCOMPLETE`: neither, but an agent failed
   - `✅ APPROVED`: otherwise. `MEDIUM` and `LOW` findings are listed but do not request changes
4. `### <Area>` for each agent, with its finding groups as `####` headings, its finding lines word for word, and its `Notes`. With no findings, write `✅ No issues found.` Leave out the four header lines, which the table replaces.
5. The footer: `🤖 Generated with [Claude Code]`

Show the person this report in full, also when it is saved to a file. Never analyze code yourself, and never shorten, reword, drop or add findings, unless the skill says how.
