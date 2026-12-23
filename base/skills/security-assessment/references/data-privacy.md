# Data protection and privacy

- **Classification:** which fields are personal or sensitive, and where each is stored and copied (database, cache, search index, analytics, third parties).
- **Retention and deletion:** a defined period; deletion reaches copies and backups.
- **PII in logs:** request bodies, headers, tokens, emails or identifiers written to logs or error trackers.
- **Data residency:** regions in IaC and third-party endpoints.
- **Non-production data:** real personal data in fixtures or seeds.
- **Backup and restore:** backups configured and encrypted; restore tests are not visible in code, so ask.
