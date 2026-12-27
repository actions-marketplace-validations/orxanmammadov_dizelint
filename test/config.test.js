import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ignoring, parseConfig } from '../lib/config.js';

test('ignore patterns', () => {
  const hits = (pattern, ...paths) => paths.map(path => ignoring([pattern])(path));
  assert.deepEqual(hits('vendor', 'l/vendor/x.json', 'vendor', 'l/vendors/x.json'), [true, true, false]);
  assert.deepEqual(hits('*.draft.json', 'a/b/tr.draft.json', 'tr.json'), [true, false]);
  assert.deepEqual(hits('l/*/x.json', 'l/tr/x.json', 'l/tr/y/x.json', 'k/l/tr/x.json'), [true, false, false]);
  assert.deepEqual(hits('**/old/**', 'old/a.json', 'l/old/a.json', 'l/older/a.json'), [true, true, false]);
  assert.deepEqual(hits('./l/tr/', 'l/tr/a.json', 'l/tr.json'), [true, false]);
  assert.equal(ignoring()('x'), false);
});
test('settings are validated', () => {
  for (const raw of ['{', '[]', '{"ignored":[]}', '{"strict":"yes"}', '{"folders":"l"}', '{"only":[1]}']) assert.throws(() => parseConfig(raw, 'c.json'), /c\.json/);
  assert.deepEqual(parseConfig('{"$schema":"x","strict":true}', 'c.json').strict, true);
});

const root = fileURLToPath(new URL('..', import.meta.url));
function project(t, files) {
  const cwd = mkdtempSync(join(tmpdir(), 'dizelint-config-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, name)), { recursive:true });
    writeFileSync(join(cwd, name), text);
  }
  return (file, args = [], env = {}) => spawnSync(process.execPath, [join(root, file), ...args], { cwd, encoding:'utf8', env:{ ...process.env, GITHUB_STEP_SUMMARY:'', ...env } });
}
const files = {
  'dizelint.config.json': '{"folders":["lang"],"ignore":["vendor"],"only":["placeholder","extra"]}',
  'lang/en/a.php': "<?php return ['k' => ':name', 'm' => 'x'];", 'lang/tr/a.php': "<?php return ['k' => ':ad', 'e' => 'y'];",
  'lang/en/b.php': "<?php return require 'a.php';", 'lang/tr/b.php': "<?php return require 'a.php';",
  'lang/vendor/p/en/v.php': "<?php return ['k' => ':name'];", 'lang/vendor/p/tr/v.php': "<?php return ['k' => ''];",
  'vendor/autoload.php': '', 'vendor/p/lang/en/z.php': "<?php return ['k' => 'x'];", 'vendor/p/lang/tr/z.php': "<?php return [];"
};
test('the cli runs from a settings file', t => {
  const run = project(t, files);
  const result = run('bin/dizelint.js');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /placeholder \/k — expected :name \/ unexpected :ad/);
  assert.match(result.stdout, /1 translations · 2 checked · 1 errors · 1 warnings/);
  assert.match(result.stderr, /skipped lang\/en\/b.php, no PHP array/);
  assert.equal(run('bin/dizelint.js', ['--only', 'extra']).status, 0);
  assert.equal(run('bin/dizelint.js', ['--only', 'extra', '--strict']).status, 1);
  assert.equal(run('bin/dizelint.js', ['--ignore', 'lang/tr']).status, 2);
  assert.equal(run('bin/dizelint.js', ['--config', 'none.json']).status, 2);
  assert.doesNotMatch(run('bin/dizelint.js', ['.']).stdout, /z\.php/);
  assert.equal(run('bin/dizelint.js', ['lang/en/a.php', 'dizelint.config.json']).status, 2);
});
test('the action reads PHP folders, its ignore input and the settings file', t => {
  const run = project(t, files);
  const env = { GITHUB_WORKSPACE:'', INPUT_DIRECTORY:'lang', INPUT_SOURCE:'', INPUT_TARGETS:'', INPUT_COVERAGE:'false', INPUT_IGNORE:'vendor\n' };
  const result = run('review.cjs', [], env);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /::error file=lang\/tr\/a.php,line=1/);
  assert.doesNotMatch(result.stdout, /v\.php/);
  assert.doesNotMatch(run('review.cjs', [], { ...env, INPUT_IGNORE:'' }).stdout, /v\.php/);
  const { 'dizelint.config.json':_, ...rest } = files;
  assert.match(project(t, rest)('review.cjs', [], { ...env, INPUT_IGNORE:'' }).stdout, /v\.php/);
});
test('cli and action read YAML folders', t => {
  const run = project(t, { 'l/en.yml': 'en:\n  a: "%{n}"\n', 'l/tr.yml': 'tr:\n  a: x\n', 'l/az.yml': 'en:\n  a: x\n', 'l/devise.en.yaml': 'en:\n  b: x\n', 'l/devise.tr.yaml': 'tr:\n  b: y\n' });
  const cli = run('bin/dizelint.js', ['l']);
  assert.equal(cli.status, 2);
  assert.match(cli.stdout, /l\/tr.yml:2 {2}error {2}placeholder \/a/);
  assert.match(cli.stderr, /l\/az.yml:1 Expected the language "az"/);
  const action = run('review.cjs', ['l']);
  assert.equal(action.status, 2);
  assert.match(action.stdout, /placeholder: expected \{n\}/);
});
