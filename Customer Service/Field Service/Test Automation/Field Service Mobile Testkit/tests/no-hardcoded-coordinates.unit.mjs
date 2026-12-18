import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['src', 'tools'];
const literalInput = /input\s+(?:tap|swipe|touchscreen\s+(?:tap|swipe))\s+\d/;
const offenders = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(mjs|js)$/.test(entry)) {
      readFileSync(path, 'utf8').split(/\r?\n/).forEach((line, index) => {
        if (literalInput.test(line)) offenders.push(`${path}:${index + 1}: ${line.trim()}`);
      });
    }
  }
}

roots.forEach(walk);
assert.deepEqual(offenders, [], `Hardcoded adb input coordinates found:\n${offenders.join('\n')}`);
console.log('no-hardcoded-coordinates.unit ok');
