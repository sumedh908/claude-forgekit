# Set up

For `/forgekit:factory init`. `F` and the rules are those of [SKILL.md](SKILL.md), which also gives `PROJECT_DIR`.

Claude Code asks the person to confirm every `F configure`. So ask all the questions below first, then save the answers with one call that has all the options.

1. `F init --project-dir '<PROJECT_DIR>'`. If this is not a Git repository or has no commit, ask before running `git init` or making a first commit.
2. If `project` is null, confirm the `detected` main branch, setup command, test command and start command (which runs the application, for the final approval to try it) with `AskUserQuestion`, then `F configure --main '<branch>' --setup '<command>' --test '<command>' --start '<command>'` (`''` for none). Without a test command, warn that the person has to merge every pull request without passing checks on GitHub.
3. If tests share a database, a port or other state, so that two jobs cannot test at the same time, add `--parallel 1`. Otherwise up to 3 jobs run at once. Files that nearly every change touches, such as a changelog, would make jobs wait for each other: the person can list them in `parallel.ignore` of `docs/factory/project.json`.
4. Pull requests, unless `pullRequests.isAllowed`, also in a project that was set up before: every job is merged through one.
   - With a `problem`, say what it is and that jobs stop before the merge until it is solved. If the remote is not called `origin`, use `F configure --remote '<name>'` and `F init` again.
   - Otherwise ask with `AskUserQuestion`, naming the `repository` and the main branch: may the factory push job branches there, open a pull request for each approved job, and merge it when its checks pass? Then `F configure --pull-requests yes` or `no`. Never answer this for the person.
5. If `project.autoMerge` is not set, ask who merges, and recommend the first for a project's first jobs. Then `F configure --auto-merge never` or `low-risk`.
   - **You merge everything** (`never`): the factory says for each pull request whether it would have merged it. `report` sums that up.
   - **The factory merges low-risk changes** (`low-risk`): only tested ones. Migrations, access control, secrets, billing, CI, dependencies, `.claude/`, deleted tests and large changes stay with the person. They can name more files and folders in `risk.paths` of `docs/factory/project.json`, and change `risk.maxLines`.
6. If `project.isolation` is not set, ask where jobs run, then `F configure --isolation none` or `container`.
   - **On this machine** (`none`): in Git worktrees. Needs nothing else.
   - **In a dev container** (`container`): keeps the agents away from other folders and sign-ins. Needs Docker. Read [isolation.md](isolation.md) and guide the person through **Set up** there. If `devcontainer.isCreated` is false, show what to add to their own file from the `template`. Jobs then start only inside the container, so stop here after the last step.
7. Sharing with a team, unless `share.isAllowed` or `share.address` is null:
   - Ask whether teammates should see the jobs and be able to continue them. Say what that means: the factory pushes the branch `factory-state` with requests, specs and reviews, and the branches of unfinished jobs, and **everyone who can read the repository can read them**. If `pullRequests.isPublic`, say that this is the whole internet, and recommend no. Then `--share yes` or `no`. Never answer this for the person. Details: [team.md](team.md).
   - If `share.hasState`, the team uses it already. Recommend yes, and in step 2 offer the commands in `share.suggested` instead of the `detected` ones. They come from teammates and run on this machine, so show each one. If its `risk`, `parallel` or `limits` differ from the settings here, show the difference, and let the person decide whether to copy them into `docs/factory/project.json`.
8. Offer to add these permission rules to `.claude/settings.local.json`, so that runs do not stop to ask. Show them and add them **only after a yes**, keeping what the file has: `Bash(node "<script path>" *)`, `Edit(/docs/factory/**)`, `Edit(/.worktrees/**)`, `Bash(git -C * <command> *)` for `status`, `diff`, `log`, `show`, `add`, `commit` and `merge`, and the setup, test and start commands.
9. Say that the dashboard opens in the browser with the first job, that `/forgekit:factory dashboard` opens it at any time, and that `/forgekit:factory dashboard stop` stops it.
