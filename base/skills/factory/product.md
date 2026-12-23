# New product

For a job of kind `product`. The person answers questions once, before the loop starts, also in unattended runs.

## Intake

1. **Repository.** If the folder has no Git repository or no commit, ask before running `git init -b main` and making a first commit with a `README.md` that names the product. Then do **Set up** in `SKILL.md`, if it has not been done.
2. **Questions.** Read the brief and ask with `AskUserQuestion` only what it does not answer and you cannot work out:
   - who uses it, and what the first version must do
   - the stack: recommend one that fits, with a reason
   - where data is kept, whether people sign in, where it will run
   - anything that would change the job list if you guessed wrong
3. **Commands.** Agree on the setup and test commands that the project will have, and save them with `F configure`. They do not work until the first job has created the project, so its baseline fails. That is expected.
4. `F new --kind product --title '<name>'`, then write `request.md`: the brief unchanged, followed by a section `## Answers` with each question and answer, and the agreed commands.

## Plan

`spec` produces the product spec with its job list, and `gate` judges both. With `--signoff` the person approves them instead. `F queue <id>` then creates one queued job per item, with its order. The plan job is finished and shows as done.

## Build

Run the jobs as in **Several jobs** in `SKILL.md`. The first job runs alone, because every other job is blocked by it.

- A job that becomes `needs-human` does not end the run. `F next --queued` returns the jobs that do not depend on it.
- When only jobs that wait for it are left, stop and tell the person which decision they are waiting for.
- At the end, say what works, how to start the product, and which jobs are not merged.
