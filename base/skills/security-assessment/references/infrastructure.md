# Infrastructure and cloud

Read the files only. Never call a cloud API or a cluster.

- **Exposure:** public buckets, databases and admin interfaces; `0.0.0.0/0` on management or data ports; segmentation between tiers.
- **IAM:** wildcard actions or resources, roles that can grant themselves more, long-lived access keys.
- **Containers:** non-root user, pinned minimal base image, no secrets in `ENV`, `ARG` or layers, `.dockerignore` excludes `.env` and `.git`.
- **Kubernetes:** no privileged pods, host network or host paths; `securityContext`, resource limits, network policies, scoped service accounts.
- **IaC state:** remote, encrypted and access-controlled; no state files in git.
- **Transport and edge:** TLS, security headers, WAF or rate limiting where the app relies on them.
- Map to the CIS Benchmark for the platform in use only after checking the recommendation in that benchmark (see standards.md).
