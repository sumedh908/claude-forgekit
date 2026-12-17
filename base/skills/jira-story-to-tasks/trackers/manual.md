# Tracker: manual (pasted text, files, other trackers)

## Fetch

Use the pasted story text, or `Read` the given file. Ask for any missing title, description or
acceptance criteria. Use the ticket key in the text as the story key, or `S1`, `S2`, ... when there
is none.

## Create

Write one file per story to `docs/tasks/<key>-subtasks.md`: the story title, every sub-task with
its description and `Blocked by: ST{N}` lines, then the gaps and questions. If the file exists,
update the sub-tasks that carry the same marker instead of duplicating them. Report sub-tasks as
"written" and links as "description only".
