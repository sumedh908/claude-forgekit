// Decides from paths and sizes, never from an agent's opinion, whether a person has to merge a change.

import { DOCS, INFRA, TEST, isLogic, isSource } from './scope.mjs';

const MAX_LISTED = 3;

const LOCK_FILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock|go\.sum|packages\.lock\.json)$/i;
const DEPENDENCY_FILE = /(^|\/)(requirements[^/]*\.txt|pyproject\.toml|setup\.(py|cfg)|Pipfile|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|libs\.versions\.toml|Gemfile|composer\.json|Directory\.Packages\.props|Package\.swift|\.npmrc)$|\.(csproj|fsproj|vbproj|gemspec)$/i;
const MIGRATION = /(^|\/)(migrations?|migrate|alembic|flyway|liquibase)\/|(^|\/)V\d+__[^/]+\.sql$|(^|\/)schema\.(rb|sql)$|\.(prisma|dbml)$/i;
const DEPLOYMENT = /(^|\/)(Procfile|vercel\.json|netlify\.toml|fly\.toml|render\.ya?ml|wrangler\.(toml|jsonc?)|serverless\.ya?ml|CODEOWNERS)$/i;
const SECRET_FILE = /(^|\/)\.env(?!.*(example|sample|template))[^/]*$|\.(pem|key|p12|pfx|jks|keystore)$/i;
const ASSISTANT = /(^|\/)(\.claude\/|CLAUDE(\.local)?\.md$|AGENTS\.md$|\.mcp\.json$)/;

/** Matches one of the words as a whole part of a path in kebab-case, such as `auth` in `src/user-auth.ts`. */
const wordsPattern = (words) => new RegExp(`(^|[/._-])(${words})\\d*(?=[/._-]|$)`);
const ACCESS_WORDS = wordsPattern(
  'auth|oauth|authn|authz|authentication|authenticator|authorization|authorizer|login|logout|signin|signup|sessions?|' +
    'passwords?|passkeys?|sso|saml|oidc|jwt|permissions?|roles?|rbac|acl|access-control|csrf|cors|crypto|encryption',
);
const SECRET_WORDS = wordsPattern('secrets?|credentials?');
const BILLING_WORDS = wordsPattern(
  'billing|payments?|payouts?|checkout|invoices?|invoicing|subscriptions?|refunds?|stripe|paypal',
);

const toKebabCase = (path) => path.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase();
/** Tests and documents about a sensitive subject are not sensitive themselves. */
const isAbout = (words) => (file) => !TEST.test(file) && !DOCS.test(file) && words.test(toKebabCase(file));

const RULES = Object.freeze([
  ['database migrations', (file) => MIGRATION.test(file)],
  ['sign-in or access control', isAbout(ACCESS_WORDS)],
  ['secrets', (file) => SECRET_FILE.test(file) || isAbout(SECRET_WORDS)(file)],
  ['billing', isAbout(BILLING_WORDS)],
  ['CI, deployment or infrastructure', (file) => INFRA.test(file) || DEPLOYMENT.test(file)],
  ['the instructions of Claude Code', (file) => ASSISTANT.test(file)],
]);

const nameOf = (file) => file.split('/').at(-1);

function listed(files) {
  const rest = files.length - MAX_LISTED;
  return `${files.slice(0, MAX_LISTED).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`;
}

/** Deleted tests, except those that were only moved. */
function deletedTests({ files, deleted }) {
  const present = new Set(files.filter((file) => !deleted.includes(file)).map(nameOf));
  return deleted.filter((file) => TEST.test(file) && !present.has(nameOf(file)));
}

const isIn = (paths) => (file) =>
  paths.map((path) => path.replace(/\/+$/, '')).some((path) => file === path || file.startsWith(`${path}/`));

/** Changed lines of the program itself, because tests and generated files make a change longer, not riskier. */
function sourceLines({ files, counts }) {
  const counted = files.filter((file) => (isSource(file) || isLogic(file)) && !DOCS.test(file) && !LOCK_FILE.test(file));
  return counted.reduce((sum, file) => sum + (counts[file] ?? 0), 0);
}

/**
 * @param {{files: string[], deleted: string[], counts: Record<string, number>, packages: string[]}} change from
 *   `readChange`
 * @param {{paths: string[], maxLines: number}} settings files and folders of this project that need a person too, and
 *   how many changed source lines are still low risk
 * @returns {{level: 'low'|'high', reasons: string[]}} each reason completes "it ..."
 */
export function assessRisk(change, { paths, maxLines }) {
  const { files, packages } = change;
  const isDependency = (file) => LOCK_FILE.test(file) || DEPENDENCY_FILE.test(file) || packages.includes(file);
  const rules = [...RULES, ['dependencies', isDependency], ['paths that this project protects', isIn(paths)]];
  const reasons = rules.flatMap(([subject, matches]) => {
    const found = files.filter(matches);
    return found.length ? [`changes ${subject} (${listed(found)})`] : [];
  });
  const tests = deletedTests(change);
  if (tests.length) reasons.push(`deletes tests (${listed(tests)})`);
  const lines = sourceLines(change);
  if (lines > maxLines) reasons.push(`changes ${lines} lines of source code, more than ${maxLines}`);
  return { level: reasons.length ? 'high' : 'low', reasons };
}
