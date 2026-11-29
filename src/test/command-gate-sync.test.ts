import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { describe, it, expect } from 'vitest';

import { ADMIN_COMMANDS, FILTERED_COMMANDS } from '../command-gate.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const formatterSrc = fs.readFileSync(path.resolve(here, '../../container/agent-runner/src/formatter.ts'), 'utf8');

function extractSet(name: string): string[] {
  const m = formatterSrc.match(new RegExp(`const ${name}\\s*=\\s*new Set\\(\\s*\\[([^\\]]*)\\]`));
  if (!m) throw new Error(`Could not find "const ${name} = new Set([...])" in container/agent-runner/src/formatter.ts`);
  return [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]).sort();
}

describe('command lists stay in sync between host and container', () => {
  it('ADMIN_COMMANDS', () => {
    expect(extractSet('ADMIN_COMMANDS')).toEqual([...ADMIN_COMMANDS].sort());
  });
  it('FILTERED_COMMANDS', () => {
    expect(extractSet('FILTERED_COMMANDS')).toEqual([...FILTERED_COMMANDS].sort());
  });
});
