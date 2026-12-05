#!/usr/bin/env node
/**
 * Bump the monorepo version in lockstep.
 *
 * Usage:
 *   node scripts/bump-version.js patch    # 1.0.0 -> 1.0.1
 *   node scripts/bump-version.js minor    # 1.0.0 -> 1.1.0
 *   node scripts/bump-version.js major    # 1.0.0 -> 2.0.0
 *   node scripts/bump-version.js 1.2.3    # explicit version
 *   node scripts/bump-version.js --show   # print the current version
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const VERSIONED_FILES = [
  'package.json',
  'apps/bot/package.json',
  'apps/web/package.json',
  'packages/db/package.json',
  'packages/logger/package.json',
];
const README_FILE = 'README.md';
const ENV_EXAMPLE_FILE = '.env.example';
const COMPOSE_FILE = 'docker-compose.yml';
const COMPOSE_IMAGE = /(ghcr\.io\/surrealarts\/discord-lirdle-activity:)[A-Za-z0-9._-]+/g;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

const read = (relativePath) => readFileSync(path.join(repoRoot, relativePath), 'utf8');
const write = (relativePath, contents) =>
  writeFileSync(path.join(repoRoot, relativePath), contents);

function currentVersion() {
  const match = /"version"\s*:\s*"([^"]+)"/.exec(read('package.json'));
  if (!match) throw new Error('Could not read the root package.json version.');
  return match[1];
}

function nextVersion(current, release) {
  if (SEMVER.test(release)) return release;

  const match = SEMVER.exec(current);
  if (!match) throw new Error(`Current version "${current}" is not semver.`);
  const [major, minor, patch] = match.slice(1).map(Number);

  switch (release) {
    case 'major':
      return `${major + 1}.0.0`;
    case 'minor':
      return `${major}.${minor + 1}.0`;
    case 'patch':
      return `${major}.${minor}.${patch + 1}`;
    default:
      throw new Error(
        `Unknown release "${release}". Use major, minor, patch, or an explicit x.y.z version.`,
      );
  }
}

function setPackageVersion(relativePath, version) {
  const contents = read(relativePath);
  const updated = contents.replace(/"version"\s*:\s*"[^"]*"/, `"version": "${version}"`);
  if (updated === contents) throw new Error(`No version field found in ${relativePath}.`);
  write(relativePath, updated);
}

function tryUpdate(relativePath, pattern, replacement) {
  try {
    const contents = read(relativePath);
    const updated = contents.replace(pattern, replacement);
    if (updated !== contents) write(relativePath, updated);
  } catch {
    // File is optional (e.g. a deployment without the template files).
  }
}

const requested = process.argv[2];

if (!requested || requested === '--help' || requested === '-h') {
  console.log('Usage: node scripts/bump-version.js <major|minor|patch|x.y.z|--show>');
  process.exit(requested ? 0 : 1);
}

const current = currentVersion();

if (requested === '--show') {
  console.log(current);
  process.exit(0);
}

try {
  const version = nextVersion(current, requested);

  for (const file of VERSIONED_FILES) {
    setPackageVersion(file, version);
  }
  tryUpdate(README_FILE, /version-\d+\.\d+\.\d+-blue/, `version-${version}-blue`);
  tryUpdate(ENV_EXAMPLE_FILE, /^VERSION=.*$/m, `VERSION=${version}`);
  // The compose file pins the release, so it has to move with the version.
  // A function avoids `$1`+version turning into the `$11` backreference.
  tryUpdate(COMPOSE_FILE, COMPOSE_IMAGE, (match, prefix) => `${prefix}${version}`);

  console.log(`Bumped ${current} -> ${version}`);
  console.log(`  updated: ${VERSIONED_FILES.join(', ')}`);
  console.log(`  updated when present: ${README_FILE}, ${ENV_EXAMPLE_FILE}, ${COMPOSE_FILE}`);
  console.log('');
  console.log('Next steps:');
  console.log(`  git add -A && git commit -m "chore: release v${version}"`);
  console.log(`  git tag v${version}`);
} catch (error) {
  console.error(`bump-version: ${error.message}`);
  process.exit(1);
}
