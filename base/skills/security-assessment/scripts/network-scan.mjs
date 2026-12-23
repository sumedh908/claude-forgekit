// Runs the installed scanners including those that send data out or download rules.
// Kept apart from run-scanners.mjs so that the skill does not pre-approve it.
// Usage: node network-scan.mjs [path] [--only name,name]
import { repoRoot, runCli } from './lib.mjs';
import { parseScanArgs, runScanners } from './run-scanners.mjs';

await runCli((args) => runScanners(repoRoot(), { ...parseScanArgs(args), allowNetwork: true }));
