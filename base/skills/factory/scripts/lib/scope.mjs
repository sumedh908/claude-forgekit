// Which reviewers a change needs. Which agent and model each one uses is in SKILL.md.

const SOURCE = /\.(m|c)?(j|t)sx?$|\.(vue|svelte|astro|html|s?css|less|py|go|rs|java|kts?|scala|groovy|cs|fs|vb|php|rb|swift|dart|exs?|erl|clj|c|h|cc|cpp|cxx|hpp|m|mm|lua|r|jl|sh|bash|ps1|sql|graphql|proto)$/i;
const STYLE = /\.(s?css|less)$/i;
export const TEST = /(^|\/)(tests?|__tests__|spec|e2e)\/|[._-](test|spec)s?\.[^/]+$|(^|\/)test_[^/]+\.py$|Tests?\.(java|kt|cs)$|Spec\.cs$/;
const CONFIG = /\.(json|jsonc|ya?ml|toml|ini|cfg|conf|properties|xml|env|gradle|csproj|lock|mod|sum)$|(^|\/)(\.env[^/]*|Dockerfile[^/]*|Makefile|Gemfile|Procfile|requirements[^/]*\.txt)$|(^|\/)\.[^/]+rc$/i;
export const DOCS = /\.(md|mdx|rst|adoc|txt)$|(^|\/)docs\/|(openapi|swagger)[^/]*\.(ya?ml|json)$/i;
const SCHEMA = /(^|\/)(migrations?|migrate|alembic|flyway|liquibase)\/|(^|\/)schema\.(prisma|rb|sql|graphql)$|\.(prisma|dbml)$|[._-](schema|migration|entity)\.[^/]+$|(^|\/)V\d+__[^/]+\.sql$|(^|\/)(models|entities)\/[^/]+$/i;
const QUERY_FILE = /\.sql$|(^|\/)[^/]*(repository|repositories|dao|quer(y|ies))[^/]*\.[a-z]+$|(^|\/)(repositories|dao|queries)\//i;
export const INFRA = /\.(tf|tfvars|hcl|jenkinsfile)$|(^|\/)(terraform|jenkins|k8s|kubernetes|helm|\.circleci|\.github\/(workflows|actions))\/|(^|\/)(Jenkinsfile|Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|\.gitlab-ci\.yml|azure-pipelines\.yml|bitbucket-pipelines\.yml)$/i;

const QUERY_CODE = /\b(SELECT\s.+\sFROM|INSERT\s+INTO|UPDATE\s.+\sSET|DELETE\s+FROM)\b|\bprisma\.\w+\.|\.(createQueryBuilder|findMany|findUnique|findAll|findOne|aggregate|executeQuery|query|rawQuery|\$queryRaw\w*)\s*\(|\bsession\.(query|execute|scalars)\(|\.objects\.(filter|get|all|create)\(|\bdb\.\w+\(/;
const AI_FILE = /(^|\/)(prompts|evals)\/|(^|\/)promptfooconfig[^/]*\.(ya?ml|json|[cm]?[jt]s)$|\.prompt(y|\.(md|txt|ya?ml))?$/i;
/** Lines that use a language model. Only names that mean nothing else, so `messages.create` alone is not one. */
const AI_CODE = Object.freeze([
  /\b(from|require\(|import\()\s*['"](@anthropic-ai|openai|@google\/(genai|generative-ai)|@google-cloud\/vertexai|@aws-sdk\/client-bedrock[\w-]*|@langchain|langchain|llamaindex|ai|@ai-sdk|@mistralai|cohere-ai|ollama|groq-sdk)(\/[^'"]*)?['"]/,
  /^\s*(from|import)\s+(anthropic|openai|google\.(genai|generativeai)|vertexai|langchain\w*|langgraph|llama_index|litellm|ollama|mistralai|cohere|groq|dspy|crewai|ragas)\b/,
  /\bcom\.(anthropic|openai)\.|\bdev\.langchain4j\b|\borg\.springframework\.ai\b|\bMicrosoft\.(SemanticKernel|Extensions\.AI)\b|\bAzure\.AI\.OpenAI\b|github\.com\/(anthropics|openai|sashabaranov|tmc\/langchaingo)\b/,
  /\bchat\.completions\.\w+\(|\bresponses\.create\(|\bmessages\.stream\(|\b(generateText|streamText|generateObject|streamObject)\(|\bInvokeModel(WithResponseStream)?(Command)?\b|\.invoke_model\w*\(/,
  /['"`](claude-|gpt-\d|gemini-\d)|\b(api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com)\b/,
]);
const DOCUMENTED_CODE = /^\s*(\/\*\*|\*\s|\/\/\/|"""|''')|^\s*(export|public|pub|def|func|module\.exports)\b/;

export const isSource = (file) => SOURCE.test(file) && !TEST.test(file);
const isLogic = (file) => isSource(file) && !STYLE.test(file) && !DOCS.test(file);

/** In the order the dashboard shows them. `reason` says why a reviewer that does not apply is skipped. */
const REVIEWERS = Object.freeze([
  {
    name: 'security',
    applies: ({ files }) => files.some((file) => [SOURCE, CONFIG, INFRA, SCHEMA].some((kind) => kind.test(file))),
    reason: 'no code or configuration changed',
  },
  { name: 'code', applies: ({ files }) => files.some((file) => SOURCE.test(file)), reason: 'no source code changed' },
  { name: 'tests', applies: ({ files }) => files.some(isLogic), reason: 'no business logic changed' },
  {
    name: 'performance',
    applies: ({ files }) => files.some((file) => isLogic(file) || SCHEMA.test(file)),
    reason: 'no source or schema files changed',
  },
  { name: 'clean-code', applies: ({ files }) => files.some(isSource), reason: 'no source code changed' },
  {
    name: 'db-schema',
    applies: ({ files }) => files.some((file) => SCHEMA.test(file)),
    reason: 'no database schema or migration changed',
  },
  {
    name: 'db-query',
    applies: ({ files, lines }) =>
      files.some((file) => QUERY_FILE.test(file) && !SCHEMA.test(file)) || lines.some((line) => QUERY_CODE.test(line)),
    reason: 'no data access code changed',
  },
  { name: 'infra', applies: ({ files }) => files.some((file) => INFRA.test(file)), reason: 'no Terraform or CI/CD files changed' },
  {
    name: 'docs',
    applies: ({ files, lines }) =>
      files.some((file) => DOCS.test(file)) || lines.some((line) => DOCUMENTED_CODE.test(line)),
    reason: 'no documentation or documented code changed',
  },
  {
    name: 'evals',
    applies: ({ files, lines }) =>
      files.some((file) => AI_FILE.test(file)) || lines.some((line) => AI_CODE.some((kind) => kind.test(line))),
    reason: 'no code, prompt or evaluation of a language model changed',
  },
  {
    name: 'db-architecture',
    applies: () => false, // file names cannot show it, so only the orchestrator adds it
    reason: 'the job is not about how data access is organized',
  },
]);

export const REVIEWER_NAMES = Object.freeze(REVIEWERS.map(({ name }) => name));

/**
 * @param {string} diff unified diff, run with `core.quotepath=off`
 * @returns {string[]} the added and removed lines of its source files, without their `+` or `-`
 */
export function changedSourceLines(diff) {
  const lines = [];
  let isHeader = true;
  let isRelevant = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      isHeader = true;
      isRelevant = false;
    } else if (line.startsWith('@@')) {
      isHeader = false;
    } else if (isHeader) {
      isRelevant ||= /^(---|\+\+\+) /.test(line) && SOURCE.test(line.trimEnd());
    } else if (isRelevant && /^[+-]/.test(line)) {
      lines.push(line.slice(1));
    }
  }
  return lines;
}

/**
 * Decides from the changed paths, and for queries and documented code also from the changed lines.
 * @param {{files: string[], lines: string[]}} change `files` includes deleted ones; `lines` are of source files
 * @returns {{applies: string[], skipped: Record<string, string>}} reviewer names, and why the others are skipped
 */
export function reviewersFor(change) {
  const applies = REVIEWERS.filter((reviewer) => reviewer.applies(change)).map(({ name }) => name);
  const skipped = REVIEWERS.filter(({ name }) => !applies.includes(name)).map(({ name, reason }) => [name, reason]);
  return { applies, skipped: Object.fromEntries(skipped) };
}
