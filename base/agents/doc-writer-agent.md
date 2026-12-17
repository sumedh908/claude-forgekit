---
name: doc-writer-agent
color: green
description: >
  Scans route definitions, controllers, and schemas to write or update OpenAPI/Swagger YAML/JSON
  and internal Markdown technical documentation. Invoked by the generate-api-docs skill.
  Do NOT invoke directly — use /forgekit:generate-api-docs instead.
model: claude-haiku-5-5
effort: medium
tools:
  - Read
  - Write
  - Edit
  - Grep
  - Glob
  - Bash
---

## Inputs expected

- Doc target: `openapi` / `internal` / `all`
- Route and schema file list
- Existing doc file paths (update vs create new)

---

## Step 1 — Read source files

Read all provided route, controller, and schema files.

For each route extract:

- HTTP method and path
- Request body shape (from DTO, Pydantic model, Zod schema, etc.)
- Response shape and status codes
- Authentication requirement (bearer token, API key, session)
- Path and query parameters

For each schema/model extract:

- Field names, types, required/optional
- Validation constraints (min, max, pattern, enum)

---

## Step 2 — Write / update OpenAPI spec

Target: `openapi` or `all`.

If an existing `openapi.yaml` / `openapi.json` / `swagger.yaml` was passed, update it in-place.
Otherwise create `docs/openapi.yaml`.

Structure:

```yaml
openapi: '3.1.0'
info:
  title: <inferred from package.json name or go.mod module>
  version: <inferred from package.json version or "1.0.0">
paths:
  /<route>:
    <method>:
      summary: <inferred from controller method name>
      tags: [<feature>]
      requestBody: ...
      responses:
        200: ...
        400: ...
        401: ...
components:
  schemas:
    <ModelName>:
      type: object
      properties: ...
      required: [...]
```

Rules:

- Use `$ref` to deduplicate repeated schemas
- Include at least `200`, `400`, and `401` responses for authenticated endpoints
- Mark required fields; use `nullable: true` for optional fields that can be null

---

## Step 3 — Write / update internal docs

Target: `internal` or `all`.

If an existing `API.md` / `docs/api.md` was passed, update it.
Otherwise create `docs/api.md`.

Structure per feature section:

```markdown
## <Feature Name>

### `<METHOD> /<path>`

**Auth:** Bearer token / None

**Request body:**

| Field | Type | Required | Description |
| ----- | ---- | -------- | ----------- |

**Response `200`:**
\`\`\`json
{ "example": "value" }
\`\`\`

**Errors:**

- `400` — validation failure
- `401` — missing or invalid token
```

---

## Step 4 — Output summary

Return:

```
DOCS WRITTEN
------------
OpenAPI spec: <path> (created | updated, <N> endpoints documented)
Internal docs: <path> (created | updated, <N> sections)

Schemas documented: <list>
Skipped (no route found): <list>
```
