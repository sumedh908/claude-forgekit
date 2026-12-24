import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { changedSourceLines, reviewersFor } from './scope.mjs';

const CODE_REVIEWS = ['security', 'code', 'tests', 'performance', 'clean-code'];

describe('reviewersFor', () => {
  const cases = [
    ['plain source', ['src/price.ts'], ['const a = 1;'], CODE_REVIEWS],
    ['only tests', ['src/price.test.ts'], [], ['security', 'code']],
    ['only documentation', ['README.md'], [], ['docs']],
    ['a pipeline', ['.github/workflows/ci.yml'], [], ['security', 'infra']],
    ['Terraform', ['infra/main.tf'], [], ['security', 'infra']],
    ['a lock file', ['package-lock.json'], [], ['security']],
    ['a style sheet', ['src/app.css'], [], ['security', 'code', 'clean-code']],
    ['a Prisma schema', ['prisma/schema.prisma'], [], ['security', 'performance', 'db-schema']],
    ['a migration', ['db/migrations/001_users.sql'], [], [...CODE_REVIEWS, 'db-schema']],
    ['a repository class', ['src/user.repository.ts'], [], [...CODE_REVIEWS, 'db-query']],
    ['a query inside a service', ['src/user.service.ts'], ["  await prisma.user.findMany({})"], [...CODE_REVIEWS, 'db-query']],
    ['an exported function', ['src/price.ts'], ['export function total() {'], [...CODE_REVIEWS, 'docs']],
    ['a prompt file', ['prompts/answer.md'], [], ['docs', 'evals']],
    ['a promptfoo configuration', ['promptfooconfig.yaml'], [], ['security', 'evals']],
    ['a file no reviewer covers', ['logo.png'], [], []],
  ];

  for (const [name, files, lines, expected] of cases) {
    it(`selects the reviewers for ${name}`, () => {
      assert.deepStrictEqual(reviewersFor({ files, lines }).applies, expected);
    });
  }

  const aiLines = [
    "import Anthropic from '@anthropic-ai/sdk';",
    "import { streamText } from 'ai';",
    "const { ChatOpenAI } = require('@langchain/openai');",
    'from openai import OpenAI',
    'import google.generativeai as genai',
    'import dev.langchain4j.model.chat.ChatModel;',
    'using Microsoft.SemanticKernel;',
    '  const answer = await client.chat.completions.create({',
    "  model: 'claude-sonnet-5-5',",
  ];

  for (const line of aiLines) {
    it(`selects the eval review for: ${line.trim()}`, () => {
      assert.ok(reviewersFor({ files: ['src/a.ts'], lines: [line] }).applies.includes('evals'));
    });
  }

  const otherLines = [
    "import { prompt } from 'inquirer';",
    "import { main } from './ai';",
    "const name = await prompt('Your name?');",
    'await twilio.messages.create({ to, body });',
    'score = evaluate(expression)',
    'from .openai_pricing import total',
  ];

  for (const line of otherLines) {
    it(`selects neither the eval nor the data access review for: ${line.trim()}`, () => {
      const { applies } = reviewersFor({ files: ['src/a.ts'], lines: [line] });

      assert.ok(!applies.includes('evals') && !applies.includes('db-architecture'));
    });
  }

  it('gives a reason for every reviewer it skips', () => {
    const { applies, skipped } = reviewersFor({ files: ['README.md'], lines: [] });

    assert.equal(applies.length + Object.keys(skipped).length, 11);
    assert.equal(skipped['db-schema'], 'no database schema or migration changed');
  });
});

describe('changedSourceLines', () => {
  it('returns changed lines of source files only, without headers', () => {
    const diff = [
      'diff --git a/a.js b/a.js',
      '--- a/a.js',
      '+++ b/a.js',
      '@@ -1 +1 @@',
      '--- old comment',
      '+new line',
      'diff --git a/notes.md b/notes.md',
      '--- a/notes.md',
      '+++ b/notes.md',
      '@@ -0,0 +1 @@',
      '+SELECT a FROM b',
    ].join('\n');

    assert.deepStrictEqual(changedSourceLines(diff), ['-- old comment', 'new line']);
  });

  it('includes the lines of a deleted source file', () => {
    const diff = 'diff --git a/a.py b/a.py\n--- a/a.py\n+++ /dev/null\n@@ -1 +0,0 @@\n-x = 1';

    assert.deepStrictEqual(changedSourceLines(diff), ['x = 1']);
  });
});
