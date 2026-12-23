# Secrets and cryptography

- Run `secret-scan.mjs`; it covers the working tree and history. For each hit, decide whether it is a real credential, a test value or a placeholder, without quoting it. A secret removed from the tree but present in history is still exposed: recommend rotation.
- The scan is pattern-based. Also read configuration, CI files, Docker and compose files, seeds, notebooks and client-side bundles for credentials it would miss. Anything shipped to a browser or mobile app is public.
- **Key management:** where keys live, who can read them, rotation, separate keys per environment.
- **In transit:** TLS for every external and database connection; certificate checks not disabled (`rejectUnauthorized: false`, `verify=False`).
- **At rest:** encryption for sensitive fields, disks and backups.
- **Passwords:** a slow, salted hash (argon2id, scrypt, bcrypt). MD5, SHA-1 or plain SHA-2 for passwords is a finding.
- **Algorithms:** no ECB, static IVs, home-made schemes, or `Math.random` and similar for tokens.
