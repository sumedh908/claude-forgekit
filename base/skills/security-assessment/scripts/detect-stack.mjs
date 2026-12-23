// Reports what the repository is made of, so the assessment knows which checks apply.
// Usage: node detect-stack.mjs [path] [--range base..head]
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkRange, git, listFiles, readText, repoRoot, runCli, scopedPath } from './lib.mjs';

const LANGUAGES = {
  '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.jsx': 'JavaScript',
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.py': 'Python', '.go': 'Go', '.rs': 'Rust',
  '.java': 'Java', '.kt': 'Kotlin', '.cs': 'C#', '.rb': 'Ruby', '.php': 'PHP', '.swift': 'Swift',
  '.c': 'C', '.cpp': 'C++', '.sql': 'SQL', '.vue': 'Vue', '.svelte': 'Svelte',
};

const PATHS = {
  manifests:
    /(^|\/)(package\.json|requirements[^/]*\.txt|pyproject\.toml|Pipfile|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|Gemfile|composer\.json|[^/]+\.csproj)$/,
  lockfiles:
    /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|uv\.lock|Pipfile\.lock|go\.sum|Cargo\.lock|Gemfile\.lock|composer\.lock|packages\.lock\.json)$/,
  ci: /^\.github\/workflows\/[^/]+\.ya?ml$|(^|\/)(\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|bitbucket-pipelines\.yml)$|^\.circleci\//,
  containers: /(^|\/)(Dockerfile[^/]*|[^/]+\.Dockerfile|(docker-)?compose[^/]*\.ya?ml)$/,
  iac: /\.(tf|tfvars|bicep)$|(^|\/)(serverless\.ya?ml|cdk\.json|Pulumi\.ya?ml)$/,
  assistantConfig: /(^|\/)(\.claude\/|\.mcp\.json|CLAUDE\.md|AGENTS\.md|\.cursorrules)/,
  scannerConfig:
    /(^|\/)(\.gitleaks(\.toml|ignore)|\.semgrepignore|\.trivyignore|trivy\.yaml|\.checkov\.ya?ml|osv-scanner\.toml)$/,
};

// Matched against dependency names in manifests
const CAPABILITIES = {
  ai: /openai|anthropic|langchain|llamaindex|llama-index|@modelcontextprotocol|\bmcp\b|\bai-sdk\b|"ai"\s*:|bedrock|generativeai|transformers|pinecone|chromadb|weaviate/i,
  web: /express|fastify|koa|@nestjs|"next"|django|flask|fastapi|gin-gonic|spring-boot|rails|laravel/i,
  auth: /passport|jsonwebtoken|\bjose\b|next-auth|bcrypt|argon2|oauth|pyjwt|spring-security|devise/i,
  database: /prisma|typeorm|sequelize|mongoose|\bpg\b|mysql|sqlite|sqlalchemy|redis|mongodb|gorm/i,
};

export function detectStack(root, { path = '', range = '' } = {}) {
  const { files } = listFiles(root, { path: scopedPath(root, path), range: checkRange(range) });
  const languages = {};
  for (const file of files) {
    const language = LANGUAGES[extname(file)];
    if (language) languages[language] = (languages[language] ?? 0) + 1;
  }
  const matches = Object.fromEntries(
    Object.entries(PATHS).map(([name, regex]) => [name, files.filter((file) => regex.test(file))]),
  );
  const kubernetes = files.filter(
    (file) =>
      /\.ya?ml$/.test(file) &&
      !matches.ci.includes(file) &&
      /^apiVersion:[\s\S]*^kind:/m.test(readText(root, file).text ?? ''),
  );
  const dependencies = matches.manifests.map((file) => readText(root, file).text ?? '').join('\n');
  const capabilities = Object.keys(CAPABILITIES).filter((name) =>
    CAPABILITIES[name].test(dependencies),
  );
  let commit = null;
  try {
    commit = git(root, ['rev-parse', 'HEAD']).trim();
  } catch {
    // A repository without commits has no SHA to report
  }
  return {
    check: 'stack',
    status: 'clean',
    commit,
    uncommittedChanges: git(root, ['status', '--porcelain']).trim() !== '',
    reportsIgnored: isIgnored(root, 'security-reports/probe'),
    fileCount: files.length,
    languages,
    ...matches,
    kubernetes,
    capabilities,
    note: 'Capabilities come from dependency names: confirm them in the code.',
  };
}

export function isIgnored(root, path) {
  try {
    git(root, ['check-ignore', '-q', '--', path]);
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw error;
  }
}

function parse(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--range') options.range = args[(i += 1)];
    else if (args[i].startsWith('-')) throw new Error(`Unknown option: ${args[i]}`);
    else options.path = args[i];
  }
  return options;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCli((args) => detectStack(repoRoot(), parse(args)));
}
