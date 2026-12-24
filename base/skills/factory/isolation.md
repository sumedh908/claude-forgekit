# Run jobs in a container

Optional. Without it, jobs run on this machine in their own Git worktrees. Worktrees keep the *files* of jobs apart, but the agents can still reach the network, your other folders and your sign-ins. A dev container limits that to the project folder, one GitHub token and the sign-in of Claude Code.

## Set up

You need Docker and an editor or tool that opens [dev containers](https://containers.dev/supporting).

1. **Finish open jobs first**, or use a separate clone. Git worktrees store full paths, which differ inside the container, so a job cannot move between the two. A separate clone also keeps the container away from your working copy.
2. **Choose the container** in `/forgekit:factory init`. It adds `.devcontainer/devcontainer.json`. If the project already has a dev container, nothing is changed: copy `features`, `mounts`, `containerEnv`, `remoteEnv` and `postCreateCommand` from `assets/devcontainer/devcontainer.json` of this skill into it.
3. **Add what your project needs**, such as Python or a database, as [features](https://containers.dev/features).
4. **Create a token** at GitHub → Settings → Developer settings → Fine-grained tokens. Choose only this repository, with read and write access to *Contents* and *Pull requests*, and read access to *Actions*, *Checks* and *Commit statuses*. Add *Workflows* only if jobs may change them.
5. **Set the token** on your machine as the environment variable `FORGEKIT_GH_TOKEN`, then start the editor again so that it sees the variable. Never write it into a file of the project.
6. The remote has to use an `https://` address, because the container has no SSH key.
7. Open the project in the container, run `claude` there and sign in once.

Set your Git name and email in the container if commits need them. Then use the factory as usual. A session outside the container cannot start or continue jobs.

**To go back:** `/forgekit:factory init` again, and choose this machine. Finish the jobs in the container first.

## What it does not protect against

- The project folder is shared. Something that a job writes there, such as a script or a Git hook, runs on your machine if you start it there.
- The network is open. An agent can send what is in the container anywhere, including the token and the sign-in of Claude Code. To limit it, add a firewall as in the [reference container](https://code.claude.com/docs/en/devcontainer).
- VS Code can pass your Git credentials and SSH agent on to a container. Set `dev.containers.gitCredentialHelperConfigLocation` to `none`, and stop the SSH agent, if you do not want that.
- The container does not replace your review of risky changes.

## A lighter choice

On macOS, Linux and WSL2, the [sandbox of Claude Code](https://code.claude.com/docs/en/sandboxing) limits shell commands without a container. It does not cover the Read, Write and Edit tools, and it does not run on Windows itself. The factory does not set it up or check it.
