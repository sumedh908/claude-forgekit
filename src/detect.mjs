import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const ALWAYS = Object.freeze(['clean-code', 'documentation', 'performance', 'security', 'testing']);

const MARKER_FILES = Object.freeze({
  'package.json': ['javascript', 'node'],
  'tsconfig.json': ['typescript'],
  'go.mod': ['go'],
  'Cargo.toml': ['rust'],
  'requirements.txt': ['python'],
  'pyproject.toml': ['python'],
  'pom.xml': ['java'],
  'build.gradle': ['java'],
  'composer.json': ['php'],
});

const DEPENDENCIES = Object.freeze({
  '@angular/core': 'angular',
  express: 'express',
  next: 'nextjs',
  '@prisma/client': 'prisma',
  prisma: 'prisma',
  react: 'react',
  svelte: 'svelte',
  vue: 'vue',
});

async function packageRules(projectRoot) {
  try {
    const manifest = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'));
    const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
    return names.filter((name) => Object.hasOwn(DEPENDENCIES, name)).map((name) => DEPENDENCIES[name]);
  } catch {
    // Only used to preselect rules, so a missing or unreadable package.json means no suggestions
    return [];
  }
}

/**
 * @param {string} projectRoot
 * @returns {Promise<string[]>} rule ids that suit the files at the top of the project
 */
export async function detectRules(projectRoot) {
  const names = await readdir(projectRoot);
  const rules = new Set(ALWAYS);
  for (const name of names) {
    for (const rule of MARKER_FILES[name] ?? []) rules.add(rule);
    if (name.endsWith('.csproj') || name.endsWith('.sln')) rules.add('csharp');
    if (name.endsWith('.tf')) rules.add('terraform');
  }
  for (const rule of await packageRules(projectRoot)) rules.add(rule);
  return [...rules].map((rule) => `rule:${rule}`);
}
