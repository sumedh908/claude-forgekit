# AI and LLM features

Use only when the project calls a model, runs an agent, serves or consumes MCP tools, or retrieves documents for a model.

- **Prompt injection:** untrusted text (user input, web pages, documents, tool results) reaching a model that can act or see private data. A system prompt is not a control.
- **Sensitive data disclosure:** secrets or other users' data in prompts, context, logs or provider settings.
- **Excessive agency:** tools broader than the task, write or delete actions without confirmation, running with a service identity instead of the user's.
- **Output handling:** model output used as HTML, SQL, a shell command, a URL or code without the same checks as user input.
- **Tools and MCP:** what each tool can reach, how it authorizes, whether tool descriptions or servers are pinned and trusted.
- **RAG isolation:** retrieval filtered by the caller's permissions and tenant, not only by the prompt; who can write to the index.
- **Unbounded consumption:** limits on tokens, loop steps, tool calls, rate and cost.
- **Agents:** memory that untrusted input can write to, delegation between agents without authentication, no stop or audit for autonomous actions.
