# New product

For a job of kind `product`. The person answers questions once, before the loop starts, also in unattended runs.

## Intake

1. **Repository.** If the folder has no Git repository or no commit, ask before running `git init -b main` and making a first commit with a `README.md` that names the product. Jobs are merged through pull requests, so the product also needs a GitHub repository with the main branch pushed. If there is none, ask the person to create it and push. Then do [setup.md](setup.md), if it has not been done.
2. **Questions.** Read the brief and ask with `AskUserQuestion` only what it does not answer and you cannot work out:
   - who uses it, and what the first version must do
   - the stack: recommend one that fits, with a reason
   - where data is kept, whether people sign in, where it will run
   - if it uses a language model: which provider and model, what a good answer and an unacceptable answer look like, with an example of each, and which data the model may see. Never ask for an API key, only for the name of the variable that will hold it
   - anything that would change the job list if you guessed wrong
3. **Commands.** Agree on the setup, test and start commands that the project will have, and save them with `F configure`. They do not work until the first job has created the project. The factory expects that: it goes on, and counts every failing test of that job as new.
4. `F new --kind product --title '<name>'`, then write `request.md`: the brief unchanged, followed by a section `## Answers` with each question and answer, and the agreed commands.

## Plan

`design` produces the architecture, `design.md`. `spec` turns it into the product spec with its job list, and `gate` judges all of it. If it is sent back, it starts again at `design`. If the product uses a language model, `spec` also produces its evaluation plan (**Choose the team** in `SKILL.md`). With `--signoff` the person approves them instead: point them to `design.md` and `spec.md`. `F queue <id>` then creates one queued job per item, with its order. The plan job is finished and shows as done.

## Build

Run the jobs as in **Several jobs** in `SKILL.md`. The first job runs alone, because every other job is blocked by it.

- A job that becomes `needs-human` does not end the run. `F next --queued` returns the jobs that do not depend on it and do not change its files.
- A job whose pull request waits for a person does not end the run either. This is usual for the first job, which adds dependencies, so tell the person at once. The jobs that depend on it start after it is merged.
- When only jobs that wait for such jobs are left, stop and tell the person which decision or pull request they are waiting for. `/forgekit:factory next` continues.
- At the end, say what works, how to start the product, and which jobs are not merged.
