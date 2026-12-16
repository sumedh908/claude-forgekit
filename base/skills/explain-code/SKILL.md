---
name: forgekit:explain-code
description: >
  Invoke when the user asks to explain, describe, walk through, or understand what a specific
  file, function, class, or code block does. Accepts a file path or function name as $0.
  Triggers on: "explain this", "what does X do", "walk me through this function",
  "how does this work", "I don't understand this code".
  Do NOT invoke for: codebase overviews (use codebase-onboarding), debugging (use debug-mode),
  code review for quality issues (use code-review), or style improvements (use clean-code-audit).
disable-model-invocation: true
effort: low
argument-hint: '[file path | function name | class name]'
allowed-tools:
  - Read
  - Grep
  - Glob
  - AskUserQuestion
---

## Locate the target

If `$0` is provided:

- If it looks like a file path: read the file directly
- If it looks like a function or class name: search for its definition

!if [ -n "$0" ] && [ -f "$0" ]; then \
echo "FILE=$0"; \
elif [ -n "$0" ]; then \
echo "SEARCHING FOR: $0"; \
 grep -rn "function $0\|def $0\|class $0\|const $0\|func $0\|fn $0" --include="_.ts" --include="_.js" --include="_.py" --include="_.go" --include="_.rs" --include="_.java" --include="\*.rb" . 2>/dev/null | grep -v node_modules | head -10; \
fi

If `$0` is not provided and no code is referenced in the conversation, use `AskUserQuestion`:

```
Question : "What would you like me to explain?"
Option 1 : label="A specific file"
           description="Enter a file path to read and explain"
Option 2 : label="A function or class"
           description="Enter a symbol name to search for its definition"
Option 3 : label="Code in the conversation"
           description="Explain code you have already pasted or referenced above"
```

- **"A specific file"** → reply with `"Enter the file path:"` and wait; treat the response as a file path
- **"A function or class"** → reply with `"Enter the function or class name:"` and wait; search for its definition
- **"Code in the conversation"** → use the most recently referenced code block or file in context

---

## Explanation format

Structure the explanation as follows:

### Purpose

One sentence: what problem does this code solve or what responsibility does it hold?

### How it works

Step-by-step walkthrough. For functions: describe each logical phase (input validation → core logic → output). For classes: describe the state they hold and each public method's role.

### Key data flow

If the code moves, transforms, or persists data: trace the data path from input to output.

### Dependencies

List any non-obvious external dependencies, imported modules, or injected values that the code relies on and why.

### Edge cases and error paths

What happens on invalid input, empty state, or failure? Point to the specific lines.

### What to know before modifying this code

Any non-obvious invariants, hidden constraints, or side effects that would bite a developer making changes.

---

## Rules

- Use the same level of technical depth as the code itself — don't over-simplify for advanced code
- Reference specific line numbers when pointing to behaviour: `line 42: the guard clause exits early if...`
- Do not suggest improvements or flag style issues — this skill is for understanding only
- Do not rewrite or modify any code
- If the code is part of a larger system, note the upstream caller and downstream effects if detectable
