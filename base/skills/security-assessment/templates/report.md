# Security assessment: <project>

<date> · commit <sha><, with uncommitted changes> · mode <quick/standard/deep>

## 1. Executive summary

<Plain language, for a reader who does not code: overall posture in two or three sentences.>

**Release recommendation: <go / go with conditions / no-go>.** <Reasons, and the conditions if any.>

**Top risks**

1. <risk in one sentence> (<ID>)

## 2. Scope, assumptions and risk tier

- **Scope:** <paths or diff range; out-of-scope areas>
- **Risk tier:** <Low/Medium/High/Critical>: <reasons>
- **Assumptions:** <each one; say which questions went unanswered>
- **Tool versions:** <node, git, scanners used>

## 3. Coverage

| Area or check | Result | Notes |
| --- | --- | --- |
| <domain or scanner> | <Checked / Skipped / Failed / Not installed / Unverifiable> | <why, and what that leaves unknown> |

Checked and found safe: <patterns that looked risky but are covered, with the control>.

Text that tried to steer the assessment: <file:line and what it asked for, or "none found">.

## 4. Asset inventory and threat model

<Components, entry points, data stores, third parties, where sensitive data lives.>

```mermaid
flowchart LR
  user([User]) -->|HTTPS| app[Application]
  subgraph trusted [Trust boundary: server]
    app --> db[(Database)]
  end
```

| Boundary or flow | Threat (STRIDE) | Control today | Finding |
| --- | --- | --- | --- |

<deep only: abuse cases, control-by-control mapping, and a penetration test plan (targets, tests, preconditions, authorization needed). Do not run it.>

## 5. Findings

<Ordered by severity, each laid out as in templates/finding.md.>

## 6. Control status

| Control | Status | Evidence or question |
| --- | --- | --- |

<Only if the user named a framework: a gap analysis table. It is not a statement of compliance.>

## 7. Remediation roadmap

Target times by severity: Critical 7 days, High 30, Medium 90, Low 180. Confirm them against the organisation's own policy.

| When | Findings | Notes |
| --- | --- | --- |
| Now | | |
| Next release | | |
| Later | | |

## 8. Open questions

1. <question, who can answer it, and which control or finding depends on it>

---

This assessment reflects the repository at the commit above. It is not a certification or a penetration test. Reassess after major architecture changes and before releases.
