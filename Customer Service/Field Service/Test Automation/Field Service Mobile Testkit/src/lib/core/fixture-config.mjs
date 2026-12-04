// fixture-config.mjs — resolve customer/local fixture configuration.
//
// Resolution order:
//   1. FSM_FIXTURE_CONFIG env var
//   2. config/fixture.local.json (gitignored customer/local config)

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DEFAULT_LOCAL = join('config', 'fixture.local.json');
export function resolveFixturePath(explicit = '') {
  const configured = explicit || process.env.FSM_FIXTURE_CONFIG;
  const candidate = configured || DEFAULT_LOCAL;
  if (candidate && existsSync(candidate)) return resolve(candidate);
  throw new Error(
    `Fixture configuration not found: ${resolve(candidate)}. Copy config\\fixture.example.json to config\\fixture.local.json and set FSM_FIXTURE_CONFIG to an existing file.`,
  );
}

export function readFixtureConfig(explicit = '') {
  const path = resolveFixturePath(explicit);
  const fixture = JSON.parse(readFileSync(path, 'utf8'));
  if (!fixture || typeof fixture !== 'object' || Array.isArray(fixture)
    || typeof fixture.org?.url !== 'string'
    || !/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(fixture.org.url)
    || /(?:^|\.)(?:contoso|example|your-org|yourorg)(?:\.|$)/i.test(fixture.org.url)) {
    throw new Error('Set org.url in your local fixture configuration to your signed-in environment hostname (no https://). Example/placeholder hosts cannot be used for a run.');
  }
  return { path, fixture };
}
