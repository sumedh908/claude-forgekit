# Dependencies and supply chain

- **Known vulnerabilities:** need an advisory source. Use `network-scan.mjs` after the user agrees. Without it, you may flag a version you know to be affected as `Needs verification`, naming the package and version; do not invent advisory ids.
- For each advisory, check whether the affected function is used and reachable. Note CVSS, EPSS and KEV listing when the source gives them.
- **Lockfiles and pinning:** a lockfile is committed and matches the manifest; CI installs from it (`npm ci`, `--require-hashes`); no `latest`, open ranges in production images, or dependencies from URLs and git branches.
- **Abandoned or typosquatted:** names one letter from a popular package, very new or unmaintained packages, install scripts, private package names that could be claimed on a public registry.
- **Licences:** copyleft or unknown licences in a product that is distributed.
- **SBOM:** whether the build produces one. Absence is a control status, not necessarily a finding.
