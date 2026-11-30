import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

test('hero variants accept relative images with unique positive widths', () => {
  const config = JSON.parse(readFileSync('sites/nicolebreck/practice.json', 'utf8'));
  const python = 'import json,sys; from pathlib import Path; from scripts.validate_practice_json import validate_practice_config; validate_practice_config(json.load(sys.stdin), Path("sites/nicolebreck/practice.json"))';
  const valid = config.hero.imageVariants;
  for (const [variants, passes] of [
    [valid, true],
    [[{ image: '/root.webp', width: 480 }], false],
    [[{ image: './image.webp', width: 0 }], false],
    [[{ image: './image.webp', width: true }], false],
    [[valid[0], valid[0]], false],
  ]) {
    config.hero.imageVariants = variants;
    const result = spawnSync('python3', ['-c', python], { encoding: 'utf8', input: JSON.stringify(config) });
    assert.equal(result.status === 0, passes, result.stderr);
  }
});
