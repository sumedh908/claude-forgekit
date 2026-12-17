# Tracker: GitHub issues

Uses the `gh` CLI. If `gh auth status` fails, say so and offer the manual tracker.

## Fetch

`gh issue view <number-or-url> --json number,title,body,labels,url,comments` for each story. The
story key is `#<number>`. Report a failed fetch exactly and ask whether to continue with the rest.

## Create

- **Existing sub-tasks**: `gh issue list --state all --search "skill: jira-story-to-tasks in:body" --limit 200 --json number,title,body`
  and keep those whose body names this story.
- **Create**: write the description to a temporary file, then
  `gh issue create --title "<title>" --body-file <file>`. Start the body with `Part of #<story>`.
  Add `--label` only for labels that already exist (`gh label list`); never create labels.
- **Link**: the `Blocked by: #<number>` lines in the body are the links. After creating all of a
  story's sub-tasks, add them to the story comment as a task list (`- [ ] #<number>`); post that comment
  even when there are no gaps or questions.
- **Comment**: `gh issue comment <story> --body-file <file>`. To update an earlier one, use
  `gh issue comment <story> --edit-last --body-file <file>` only when your last comment on the story
  carries the marker line.
