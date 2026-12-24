# Work as a team

With sharing on, the state of the factory is on the branch `factory-state` of the repository, next to the code. Everyone who sets up the factory sees the same jobs and can continue them. Without it, everything stays in `docs/factory/` on one machine.

## What is shared

- The board, the backlog, and the Markdown files of each job: request, spec, decisions, reviews and timeline. On GitHub, open the branch to read them.
- The commits of unfinished jobs, on their `factory/` branches. They are pushed when a step ends, so work of a step that is still running is not shared yet. This can start checks that run for every branch.
- The name from `git config user.name`, to show who runs a job.
- The settings of the project, as a suggestion. A teammate confirms the commands in `init`. Limits, `risk` and `parallel` are shown there, to copy into `docs/factory/project.json`. Later changes never apply by themselves.

Not shared: logs, because they can hold secrets, and what each person allowed. One exception: if tests failed already before a job, the end of that log is shared, because the final approval compares with it.

**Everyone who can read the repository can read all this.** Do not put secrets in a request.

## How it stays consistent

- Every factory command takes over the changes of the team first and publishes its own at the end. The branch is never pushed by force and never merged into main.
- Creating or taking a job reserves the branch for a moment, so two people never get the same one. This needs a connection. Jobs that already run on this machine go on without one, and are published later.
- Up to 3 jobs run per person. A job waits if any teammate's unmerged job changes the same files.
- A finished job stays on the branch as done.

## Answers of `F`

| Field            | Meaning                                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| `shareProblem`   | The exchange failed. Tell the person once, and go on with jobs that run here                                      |
| `takenOver`      | Somebody else continues a job of this checkout. Stop working on it, and say who has it. `kept` holds the local files |
| `ignoredEntries` | Entries of the branch that are damaged or not allowed. Tell the person: somebody may have edited the branch by hand |

If a job branch has other commits here than on the remote, `F` says how to keep them. Ask the person before you rename a branch.

## What it does not protect against

Everyone who can push to the repository can also change this branch, and so claim that a job was approved. Protect the main branch on GitHub if a review by a person has to be certain.
