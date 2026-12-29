import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const scripts = resolve(import.meta.dirname, '../scripts');

test('release builder reuses exact archive and installer and preserves a conflicting release', () => {
  const work = mkdtempSync(join(tmpdir(), 'far-release-reuse-'));
  const source = join(work, 'source');
  const output = join(work, 'output');
  const run = (command, args, cwd = source) => spawnSync(command, args, { cwd, encoding: 'utf8' });
  const good = result => assert.equal(result.status, 0, result.stderr);
  try {
    mkdirSync(join(source, 'scripts'), { recursive: true });
    for (const name of ['build-release.py', 'release-allowlist.json', 'installer-template.mjs']) {
      copyFileSync(join(scripts, name), join(source, 'scripts', name));
    }
    for (const path of ['src/index.js', 'bin/far.mjs', 'skills/freeze-audit-remediate/SKILL.md']) {
      mkdirSync(dirname(join(source, path)), { recursive: true });
      writeFileSync(join(source, path), 'fixture\n');
    }
    writeFileSync(join(source, 'package.json'), JSON.stringify({ name: 'omp-far-fixture', version: '1.2.3', engines: { bun: '>=1.4.5' } }));
    good(run('git', ['init', '-q']));
    good(run('git', ['add', '.']));
    good(run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture']));
    const args = ['-B', join(source, 'scripts/build-release.py'), output];
    good(run('python3', args));
    const identify = () => Object.fromEntries(readdirSync(output).map(name => {
      const p = join(output, name);
      return [name, [statSync(p).mtimeMs, createHash('sha256').update(readFileSync(p)).digest('hex')]];
    }));
    const before = identify();
    const repeat = run('python3', args);
    good(repeat);
    assert.match(repeat.stderr, /no recompression or output writes/);
    assert.deepEqual(identify(), before);
    writeFileSync(join(source, 'src/index.js'), 'changed\n');
    const changed = run('python3', args);
    assert.notEqual(changed.status, 0);
    assert.deepEqual(identify(), before);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
