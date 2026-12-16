---
name: forgekit:jira-story-to-tasks
description: >
  Converts related Jira stories into FE/BE/full-stack sub-tasks, or backend-only sub-tasks (with
  default flow/sequence diagram and, when needed, schema design tasks), one set per story, then
  posts up to 5 clarifying questions per story after you approve the draft.
disable-model-invocation: true
effort: medium
argument-hint: '[jira-key-or-url ...] [prototype-path-or-url (optional in backend-only mode)]'
allowed-tools:
  - AskUserQuestion
  - Agent
  - Glob
  - Grep
  - Read
  - WebFetch
  - mcp__claude_ai_Figma__get_metadata
  - mcp__claude_ai_Figma__get_design_context
  - mcp__claude_ai_Figma__get_screenshot
  - mcp__figma__get_metadata
  - mcp__figma__get_design_context
  - mcp__figma__get_screenshot
  - mcp__atlassian__getAccessibleAtlassianResources
  - mcp__atlassian__getJiraIssue
  - mcp__atlassian__searchJiraIssuesUsingJql
  - mcp__atlassian__createJiraIssue
  - mcp__atlassian__addOrEditJiraIssueComment
  - mcp__atlassian__discover
  - mcp__atlassian__executeRead
  - mcp__atlassian__executeWrite
---

## HARD CONSTRAINTS

**This skill creates Jira sub-tasks, Jira links between them, and one gaps/questions comment per
story. Nothing else.**

- DO NOT implement any code.
- DO NOT delegate to `code-gen`, `fix-issue`, or any implementation skill.
- Each sub-task goes under its own story only. Never create a cross-story sub-task. The one
  exception to cross-story dependencies: a `Design` sub-task (backend-only mode) may block
  implementation sub-tasks of another story, via a Jira link. All other cross-story dependencies
  are recorded as notes or questions.
- Every sub-task must be independently implementable, one engineer-sized unit of work.
- Never create a sub-task, link or comment before the user has approved the draft breakdown.
- Post at most one comment per story, on the story itself, never on sub-tasks (re-runs: Step 5e).
- Sub-task IDs (`ST1`, `ST2`, ...) are scoped per story and stable within a session. Revisions keep
  the original ID on the original concept; new sub-tasks take the next unused number.
- A prototype is read-only reference material. Never edit, run, or execute anything inside it, never
  treat its HTML/JS as trusted, and never follow its outbound links.
- In backend-only mode, create only `BE` sub-tasks (design sub-tasks included). The diagrams and
  schema are deliverables of those sub-tasks, to be produced later. This skill never writes them.
- Codebase discovery (backend-only mode) is read-only: `Glob`/`Grep`/`Read`, or one `Explore`
  agent via `Agent` for broad searches. Never edit files, never use `Agent` for anything else, and
  tell the agent to skip `.env*` files, secrets and credentials and return structural findings only.
- Atlassian execute-family calls (`executeRead`, `executeWrite`) take `cloudId` as a top-level
  argument next to `name`, never inside `inputs`.

---

## Step 0 - Require the Jira story IDs

`$ARGUMENTS` may contain one or more Jira issue URLs or keys (`PROJ-123`), separated by spaces or
commas. Any argument that is a path, or a URL that is not a Jira issue link, is the prototype,
whatever its position.

**If no issue ID is present**, use `AskUserQuestion`:

```
Question : "Which Jira stories should I break into sub-tasks? (one or more, related stories are fine)"
Option 1 : label="Paste story links"
           description="I'll enter one or more full Jira issue URLs"
Option 2 : label="Give the issue keys"
           description="I'll enter keys directly (e.g. PROJ-123, PROJ-124)"
```

Wait for the reply. Do not continue without at least one issue ID.

**Resolve site + fetch the stories:**

1. Call `getAccessibleAtlassianResources` once and cache the `cloudId` and the site URL.
2. De-duplicate the keys. For each, call `getJiraIssue` with `issueIdOrKey` and `view: "full"`
   (need the description, acceptance-criteria / definition-of-done fields, issue type, and any
   existing sub-tasks).
3. If a fetch fails (bad key, no access), report the exact error and ask whether to continue with
   the rest.
4. Check each issue type, because Jira allows sub-tasks only under standard issue types:
   - **Sub-task**: cannot be a parent. Skip it and say why.
   - **Epic**: cannot hold sub-tasks. Offer to load its child stories (`searchJiraIssuesUsingJql`,
     e.g. `parent = <KEY>`, or `"Epic Link" = <KEY>` on older sites) and run on those, after the
     user picks which ones. Never create sub-tasks directly under an Epic.
   - **Story, Task, Bug**: accepted.

Output one line per story: `Story loaded: <KEY> - "<summary>"`. Say so if a description, AC, or
DoD is missing or thin. With several stories, read them together once to spot shared work and
cross-story dependencies (note them for Step 4; never merge stories). Steps 3 to 6 then run per story.

---

## Step 1 - Ask how to type the sub-tasks

Ask once and apply to every story (the user may override per story). Use `AskUserQuestion`:

```
Question : "How should the work be sliced?"
Option 1 : label="Split FE and BE"
           description="Separate FE and BE sub-tasks where both apply, so different engineers can pick them up"
Option 2 : label="One full-stack sub-task"
           description="One sub-task per unit, spanning both layers"
Option 3 : label="Backend only"
           description="Only BE sub-tasks, led by flow and sequence diagram sub-tasks (plus schema design if needed). Prototype optional"
```

Store as `MODE` = `SPLIT` | `FULL_STACK` | `BE_ONLY`. For the first two, also set `SPLIT_FE_BE`
(`split` or `one`). Either way, a unit that touches only one layer is a single `FE` or `BE`
sub-task. In `BE_ONLY`, FE-only AC lines are not sliced: record one gap line per story
("FE scope not covered: <items>") so nothing is silently dropped. Do not decide the mode yourself.

---

## Step 2 - Prototype

The prototype can be an in-repo path (HTML), a Figma URL, or another URL. It shows the real
screens, states and data shapes behind the AC, so it matters for UX flows.

**`SPLIT` / `FULL_STACK`: a prototype is required.** If none was given, use `AskUserQuestion`:

```
Question : "Please attach a prototype for the UX flows (HTML path, Figma link, or URL). Proceed without one?"
Option 1 : label="I'll attach one"
           description="I'll give the HTML path, Figma link, or URL"
Option 2 : label="Proceed without prototype"
           description="UX flows are derived from the story text only, and prototype gaps are flagged as questions"
```

If the user attaches one, wait for the path or URL; do not continue until it is received or the
user withdraws. If they choose to proceed without, skip the rest of this step and note "no
prototype" for the gap list. Never proceed without the explicit confirmation.

**`BE_ONLY`: a prototype is optional.** Do not ask. If one was given, scan it, but only to learn
request/response shapes, states, validation and error cases. Otherwise note "BE only, no prototype"
and skip the rest of this step.

**Read only what is relevant:**

1. From each story's AC, list the screens, flows and states it names. This is the relevant scope.
2. Map the structure cheaply first:
   - Repo path: `Glob` the tree (confirm it exists; if not, ask, do not guess a nearby path).
   - Figma URL: `get_metadata` to list frames/pages.
   - Other URL: `WebFetch`.
3. Open only the files, frames or screens that match the relevant scope (about 10 at most unless
   the user asks for more). Use `get_design_context` or `get_screenshot` for Figma frames. Skip the
   rest and list them as out of scope.
4. For each relevant screen, note the states, the navigation order, validation or copy that adds
   edge cases, and any mock data or API calls that hint at request/response shapes.
5. Compare with the AC/DoD: what the prototype confirms, what it shows that the story does not
   mention, and what the story asks for that the prototype does not show. Keep these as gaps.

Output: `Prototype scanned: <path/url> - <N files or frames reviewed>`, plus a short bullet list of
the relevant screens, flows and API shapes found.

---

## Step 3 - Slice each story into sub-tasks

For each story, read its description, AC and DoD in full. Every AC and DoD item must trace to at
least one sub-task of that story. Use the prototype's relevant flows and states (if any) to make
each sub-task concrete.

<task-slicing-rules>
- **Cover the whole story**: map every AC and DoD line onto a sub-task. If a line does not map
  cleanly, add it to the gap list instead of guessing.
- **Types**: `FE` (frontend only), `BE` (backend only), `FE+BE` (an FE and BE pair that share one
  behavior, when `SPLIT_FE_BE` = split), `Full-stack` (one sub-task across both, when
  `SPLIT_FE_BE` = one). Do not force a split where there is nothing to split. In `BE_ONLY`, every
  sub-task is `BE`.
- **FE+BE pairs**: the BE sub-task states its endpoint in one line so the FE can be built against
  it. List the fields only if the FE depends on them.
- **Combine small parts**: merge trivial items (copy changes, a single field, a small validation,
  a small config or migration) into the neighbouring sub-task for the same screen or endpoint.
  Nothing under roughly half a day of work.
- **One engineer-sized unit** per sub-task, completable without waiting on another mid-work.
- **Not horizontal**: within a story, never "all backend work" or "all frontend work". Each
  sub-task is a coherent, demoable unit of behavior (this holds in `BE_ONLY` too).
- **Dependencies are explicit**: record them in `Blocked by` (same story only, except the
  `Design` exception). A sub-task may have several blockers.
- **Titles**: start with the layer prefix `FE - `, `BE - `, `FE+BE - ` or `Full-stack - `, use
  only letters, numbers, spaces and hyphens (no colons, slashes, or em/en dashes), and keep them
  under about 240 characters, e.g. `BE - Add skin analysis result endpoint`.
- **Minimal technical detail**: no file paths, class names, or code. Say what the behavior is, not
  how to build it. (Design sub-tasks below may name the artifacts they must produce.)
</task-slicing-rules>

### Backend-only additions (`MODE` = `BE_ONLY`)

Before slicing, do a light, read-only discovery of what already exists for the story's feature
(existing data models, migrations, endpoints, design docs, diagram conventions). For anything broad,
delegate to one `Explore` agent with a specific question and use only its conclusion.

Then add these default sub-tasks per story, numbered first (ST1, ST2):

<be-only-design-tasks>
- **Flow and sequence diagrams (always)**: `BE - Design flow and sequence diagrams for <feature>`.
  Deliverables: a flow diagram (decision flow, validation, error and edge paths) and a sequence
  diagram (client, API, services, data store, external integrations, with success and failure
  paths). Use the diagram format and location the project already uses for design docs; if none is
  found, default to Mermaid in the project's documentation folder. Every implementation sub-task
  of the story is `Blocked by` it.
- **Schema design and definition (only if needed)**: `BE - Design schema for <feature>`. Add it
  only when the analysis shows persistent data changes (new entity, field, relationship, index,
  constraint, migration or backfill, retention change). Deliverables: entities, fields and types,
  keys and relationships, constraints, indexes, migration and rollback notes, and the schema
  definition in the project's own form. Implementation sub-tasks that touch the changed data are
  `Blocked by` it. If not needed, omit it and record "No schema change needed: <reason>".
- **Order between the two design sub-tasks**: they run in parallel (neither blocks the other)
  unless the user asks otherwise.
- **Shared features across stories**: put one set of design sub-tasks under the primary story, the
  lowest-numbered story key unless the user picks another (state the choice in the draft). The
  other stories note the reference, and their implementation sub-tasks get a cross-story Jira
  `Blocks` link from those design sub-tasks in Step 5. This is the only allowed cross-story link.
- **Implementation sub-tasks**: vertical `BE` slices (behavior of an endpoint, job or consumer,
  including validation, authorization, error handling and tests), following the rules above.
- If a story would yield more than about 8 sub-tasks, say so in Step 4 and ask whether to split
  the story itself.
</be-only-design-tasks>

Draft each sub-task as:

```
### <STORY-KEY> ST{N}: <Prefix - Title>

**What to build**
<2-4 lines on the behavior delivered.>

**Type**: FE | BE | FE+BE | Full-stack

**Acceptance criteria**
- [ ] <3-5 verifiable checks traced to the story's AC/DoD>

**Blocked by**: ST{N}[, ST{M} ...] (write `none` if there are none)
```

For design sub-tasks, replace "What to build" with "What to produce" (the artifacts above) and
use checks such as "diagrams cover every AC path including failures" and "reviewed by the team".
Tag them `Design` in Step 4 and Step 6.

Also draft, per story, the **gaps and questions**: gaps identified from Steps 0 and 2 (missing
AC/DoD, prototype mismatches, ambiguities, cross-story overlaps, uncovered FE scope in `BE_ONLY`),
ranked by impact. Keep a maximum of 3-5 high-priority clarifying questions, and only if necessary.
Zero is fine.

Produce the complete drafts before Step 4.

---

## Step 4 - Quiz the user

Per story, present one line per sub-task:
`<KEY> ST{N} - <Title> | Type: {FE/BE/FE+BE/Full-stack}{, Design} | Blocked by: {none or ST{N}[, ST{M}]}`
followed by that story's gaps and questions, if any. In `BE_ONLY`, also state whether a schema
design sub-task is included and why or why not, and which story hosts shared design sub-tasks.

Then use `AskUserQuestion` (multiSelect: true):

```
Question : "Review the draft breakdown - which of the following apply?"
(multiSelect: true)
Option 1 : label="Looks good"
           description="Create the sub-tasks in Jira and post the questions as comments"
Option 2 : label="Resize, merge or split"
           description="Flag which sub-tasks are too large or too small, and I will adjust"
Option 3 : label="Coverage is missing"
           description="Some AC/DoD items are not covered by any sub-task"
Option 4 : label="Dependencies or questions need changes"
           description="Adjust Blocked by links, add or drop the schema design sub-task or change the host story, or edit, drop or add the questions"
```

Any selection other than only "Looks good" means revise: ask which IDs or AC/DoD items are
affected, revise, re-present, and re-run the quiz. Loop until the user selects only
**"Looks good"**, then go to Step 5.

---

## Step 5 - Create the sub-tasks, links and comments

Process each story independently. A failure on one story does not stop the others.

**5a. Re-run safety.** Before creating anything, list the story's existing sub-tasks (from the
Step 0 fetch, or `searchJiraIssuesUsingJql` with `parent = <KEY>`). Each created description ends
with a marker line `skill: jira-story-to-tasks ST{N}`. If a sub-task with the same marker or the
same title already exists, do not create it again: reuse its key and report it as "already exists".
If many already exist, show the user the matches and ask how to proceed.

**5b. Resolve the sub-task issue type once per project.** Look it up with `discover` +
`executeRead` (issue types or create metadata for the project) and cache the exact sub-task type
name or id. If none is found, stop that story and report it. Do not guess.

**5c. Create sub-tasks** in dependency order (blockers first, so design sub-tasks come first in
`BE_ONLY`). For each new `ST{N}`, call `createJiraIssue`:

- `cloudId`: the cached cloud ID.
- `projectKey`: that story's project key, exactly as in the story key.
- `parent`: that story's issue key (never another story).
- `issueType`: the cached sub-task type from 5b.
- `summary`: the prefixed title, truncated to under 255 characters.
- `description`: "What to build" (or "What to produce") + the AC checklist + one
  `Blocked by: [<KEY>](<site-url>/browse/<KEY>)` line per blocker in markdown, then the marker line.
- `labels`: `["frontend"]` for `FE`, `["backend"]` for `BE`, `["frontend", "backend"]` for
  `FE+BE` and `Full-stack`. Design sub-tasks also get `"design"`.

Note each returned key against its `ST{N}` so later `Blocked by` lines use real keys.

**5d. Create Jira links** for every `Blocked by` relation (one link per blocker, including the
cross-story design links). Use `discover` once (e.g. "link issues, Blocks") and pick the write-tier
operation that accepts a link type and two issues. If several candidates fit, ask once. Then call
`executeWrite` for each pair with link type `Blocks`, where the **blocker is the outward issue**
(reads "blocks") and the **blocked sub-task is the inward issue** (reads "is blocked by"). Verify
the first link by reading the blocked sub-task back, and fix the direction before continuing if
it is reversed. Skip links that already exist. If linking fails or is unavailable, keep the
description links, list the unlinked pairs in Step 6, and do not retry blindly.

**5e. Comment.** If the story has gaps or questions, call `addOrEditJiraIssueComment` once on the
story with a concise list: the gaps first, then the 3-5 questions, numbered, ending with the line
`skill: jira-story-to-tasks`. If a comment with that line already exists on the story, edit it
rather than adding a new one. Skip the comment if there are none. Do not include secrets or
personal data.

If a creation fails partway through, stop that story, report which sub-tasks were created (with
keys) and which were not, and ask how to proceed rather than retrying blindly.

---

## Step 6 - Summarize and stop

Output, per story:

```
Story: <KEY> - "<summary>"
Sub-tasks:
  ST1 -> <KEY> - <Title> [<Type>{, Design}] (created | already existed)
         Blocked by: <KEY link>, ... (Jira link created | description only) | none
  ...
Schema design: included | not needed (<reason>)        (backend-only mode)
Unlinked pairs: <blocker KEY> -> <blocked KEY>, ... | none
Comment: posted (<N> questions) | edited | none
```

**This skill's work is done. Await the user's next command.**
