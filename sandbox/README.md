# Sandbox

Small projects with known defects, for trying the skills and agents of the kit with real Claude Code runs. It is not part of the kit: the installer and the npm package leave it out.

```bash
node sandbox/sandbox.mjs list                                   # the cases and what a good answer contains
node sandbox/sandbox.mjs run db-review                          # one case, with the kit in the working tree
node sandbox/sandbox.mjs run agent-db-query --kit main --kit working-tree --runs 12
node sandbox/sandbox.mjs create --setup defects                 # only the project, to work in by hand
```

Each run gets a fresh project in the temp folder. The script prints that folder and keeps the full output (`.jsonl`) and the answer (`.md`) there. Delete it when you no longer need it.

- **Runs use your Claude plan or API credit.** They may run any shell command, so use the script only with a kit you trust.
- Answers vary from run to run. To compare two versions of a prompt, use about 12 runs each: a single run hid a drop in severity ratings that 12 runs showed.
- A run marked `FAILED`, for example at a usage limit, says nothing about the kit.

| Folder | Contents |
|---|---|
| `shop/` | The project: order queries, a server, and two plans |
| `defects/` | Uncommitted changes with planted defects, for the reviewers |
| `factory/` | Jobs with a `change` and a `job` folder, and decoys for the main checkout (`main/`) |
| `systems/` | A monorepo with services, queue workers and a serverless function, with four structural defects |
| `tenants/` | One application for many companies, with a cache, an assistant and a nightly job, with four structural defects |
| `empty/`, `product/` | An empty project, and factory jobs for a new product in it: one to design, one with a faulty design, one with a good design that needs a spec |
| `cases.mjs` | The prompts and what to expect |

The files in these folders are wrong on purpose. Do not fix them.
