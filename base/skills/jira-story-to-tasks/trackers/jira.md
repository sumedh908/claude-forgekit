# Tracker: Jira

Needs the Atlassian MCP server. Atlassian execute-family calls (`executeRead`, `executeWrite`) take
`cloudId` as a top-level argument next to `name`, never inside `inputs`.

## Fetch

1. Call `getAccessibleAtlassianResources` once and cache the `cloudId` and the site URL.
2. De-duplicate the keys. For each, call `getJiraIssue` with `issueIdOrKey` and `view: "full"`
   (description, acceptance-criteria / definition-of-done fields, issue type, existing sub-tasks).
3. If a fetch fails (bad key, no access), report the exact error and ask whether to continue with
   the rest.
4. Check each issue type, because Jira allows sub-tasks only under standard issue types:
   - **Sub-task**: cannot be a parent. Skip it and say why.
   - **Epic**: cannot hold sub-tasks. Offer to load its child stories (`searchJiraIssuesUsingJql`,
     e.g. `parent = <KEY>`, or `"Epic Link" = <KEY>` on older sites) and run on those, after the
     user picks which ones. Never create sub-tasks directly under an Epic.
   - **Story, Task, Bug**: accepted.

## Create

- **Existing sub-tasks**: from the Fetch result, or `searchJiraIssuesUsingJql` with `parent = <KEY>`.
- **Issue type**: resolve once per project with `discover` + `executeRead` and cache the exact
  sub-task type name or id. If none is found, stop that story and report it. Do not guess.
- **Create**: `createJiraIssue` with `cloudId`, `projectKey` (as in the story key), `parent` (that
  story, never another), `issueType`, `summary` (under 255 characters), `description`
  (blocker lines as `[<KEY>](<site-url>/browse/<KEY>)`) and `labels`.
- **Link**: use `discover` once (e.g. "link issues, Blocks") and pick the write-tier operation that
  takes a link type and two issues; if several fit, ask once. Call `executeWrite` per pair with type
  `Blocks`: the **blocker is the outward issue** ("blocks"), the **blocked sub-task is the inward
  issue** ("is blocked by"). Read the first linked sub-task back and fix the direction if reversed.
  Skip links that already exist.
- **Comment**: `addOrEditJiraIssueComment` on the story, never on sub-tasks.
