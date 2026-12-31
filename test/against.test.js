import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { changedLines } from '../lib/against.js';

function project(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'dizelint-against-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: root, stdio: 'pipe' }).toString();
  const write = files => { for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), typeof text === 'string' ? text : JSON.stringify(text, null, 2) + '\n'); } };
  git('init', '-q', '-b', 'main');
  write(files); git('add', '-A'); git('commit', '-qm', 'first');
  const run = (folder, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/dizelint.js', import.meta.url)), ...args], { cwd: join(root, folder), encoding: 'utf8' });
  return { root, git, write, run, cli: (...args) => run('.', ...args) };
}
const found = result => JSON.parse(result.stdout).flatMap(r => r.issues.map(i => [r.target, i.code, i.pointer].join(' ')));
const catalogs = { 'l/en.json': { a: 'Hi {name}', b: 'Bye {name}', c: 'Save' }, 'l/tr.json': { a: 'Selam {ad}', b: 'Hoşça kal {name}', c: 'Kaydet' } };

test('--against lists only what is new', t => {
  const p = project(t, catalogs);
  assert.equal(p.cli('l').status, 1);
  let result = p.cli('l', '--against', 'main');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /1 known, not listed/);
  // The old problem moves to another line, a new one appears, and a new text waits for its translation.
  p.write({ 'l/en.json': { new: 'New {x}', ...catalogs['l/en.json'] }, 'l/tr.json': { d: '', a: 'Merhaba {ad}', b: 'Hoşça kal {isim}', c: 'Kaydet' } });
  result = p.cli('l', '--against', 'main', '--format', 'json');
  assert.deepEqual([result.status, found(result)], [1, ['l/tr.json placeholder /b']]);
  assert.deepEqual(found(p.cli('l', '--against', 'main', '--only', 'missing,placeholder', '--format', 'json')).sort(), ['l/tr.json missing /new', 'l/tr.json placeholder /b']);
  // The same problem with another wrong name is a new one.
  p.write({ 'l/tr.json': { a: 'Merhaba {adı}', b: 'Hoşça kal {name}', c: 'Kaydet' } });
  assert.deepEqual(found(p.cli('l', '--against', 'HEAD', '--format', 'json')), ['l/tr.json placeholder /a']);
});
test('--against compares with the place where the branch began', t => {
  const p = project(t, catalogs);
  p.git('checkout', '-qb', 'work');
  p.write({ 'l/tr.json': { ...catalogs['l/tr.json'], c: 'Kaydet {x}' } }); p.git('commit', '-qam', 'work');
  p.git('checkout', '-q', 'main');
  p.write({ 'l/tr.json': { ...catalogs['l/tr.json'], a: 'Selam {name}' } }); p.git('commit', '-qam', 'fixed on main');
  p.git('checkout', '-q', 'work');
  assert.deepEqual(found(p.cli('l', '--against', 'main', '--format', 'json')), ['l/tr.json placeholder /c']);
  assert.deepEqual(found(p.run('l', '.', '--against', 'main', '--format', 'json')), ['tr.json placeholder /c']);
  assert.equal(p.cli('--against', 'main').status, 1);
});
test('--against with new files, a new source text and --fix', t => {
  const p = project(t, catalogs);
  p.write({ 'l/de.json': { a: 'Hallo {Name}', b: 'Tschüss {name}', c: 'Sichern' } });
  assert.deepEqual(found(p.cli('l', '--against', 'main', '--format', 'json')), ['l/de.json placeholder /a']);
  const fixed = p.cli('l', '--against', 'main', '--fix');
  assert.match(fixed.stderr, /corrected 1 in l\/de\.json/);
  assert.doesNotMatch(fixed.stderr, /tr\.json/);
  // A changed source text breaks translations that nobody touched.
  p.write({ 'l/en.json': { ...catalogs['l/en.json'], b: 'Bye {user}' } });
  assert.deepEqual(found(p.cli('l', '--against', 'main', '--format', 'json')).sort(), ['l/de.json placeholder /b', 'l/tr.json placeholder /b']);
});
test('--against for keys in the code', t => {
  const p = project(t, { 'l/en.json': { a: 'A', b: { c: 'C', d: 'D' } }, 'l/tr.json': { a: 'Bir', b: { c: 'İki', d: 'Üç' } }, 'src/a.js': "t('a');\nt('b.gone');\nt('b.c');\n" });
  const run = () => found(p.cli('l', '--code', 'src', '--against', 'main', '--format', 'json'));
  assert.deepEqual(run(), []);
  p.write({ 'src/a.js': "t('a');\n\nt('b.gone');\nt('b.c');\nt('b.new');\n" });
  assert.deepEqual(run(), ['src/a.js undefined /b.new']);
  p.write({ 'l/en.json': { a: 'A', b: { d: 'D' } }, 'l/tr.json': { a: 'Bir', b: { d: 'Üç' } } });
  assert.deepEqual(run().sort(), ['src/a.js undefined /b.c', 'src/a.js undefined /b.new']);
  p.write({ 'src/new.js': "t('b.gone');\n" });
  assert.ok(run().includes('src/new.js undefined /b.gone'));
});
test('--against explains what it cannot do', t => {
  const p = project(t, catalogs);
  assert.match(p.cli('l', '--against', 'nowhere').stderr, /Cannot find the branch or commit nowhere/);
  assert.equal(p.cli('l', '--against', '--output=x').status, 2);
  assert.match(p.cli('unused', '--against', 'main').stderr, /without "unused"/);
  p.git('checkout', '-q', '--orphan', 'other'); p.git('commit', '-qm', 'other');
  assert.match(p.cli('l', '--against', 'main').stderr, /No common commit with main/);
});
test('reads the line numbers of a diff', () => {
  const diff = 'diff --git a/x.js b/x.js\n--- a/x.js\n+++ b/x.js\n@@ -2 +2,2 @@\n-- y\n+++ z\n+b\n@@ -9,2 +10,0 @@\n-a\n-b\n@@ -20,0 +20 @@\n+c\ndiff --git a/o.js b/o.js\n--- a/o.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n';
  assert.deepEqual([...changedLines(diff)], [['x.js', [[2, 3], [20, 20]]], ['/dev/null', []]]);
});
test('checks one file', t => {
  const p = project(t, { ...catalogs, 'l/de.json': { a: 'Hallo {x}', b: 'Tschüss {name}', c: 'Sichern' }, 'f/en/shop.json': '{ "a": "One", "a": "Two {n}" }', 'f/tr/shop.json': { a: 'İki {x}' }, 'alone/x/en.json': { a: 'A' } });
  let result = p.cli('l/tr.json');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /l\/tr\.json:2 {2}error {2}placeholder/);
  assert.doesNotMatch(result.stdout, /de\.json/);
  // The original has only its own findings.
  result = p.cli('l/en.json');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /2 translations .* 0 errors/);
  result = p.cli('f/en/shop.json');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /DizeLint · f\/en\/shop\.json · .*1 finding\n.*duplicate/);
  assert.doesNotMatch(result.stdout, /placeholder/);
  assert.match(p.cli('f/tr/shop.json').stdout, /placeholder/);
  assert.match(p.run('l', 'tr.json').stdout, /tr\.json:2/);
  assert.match(p.cli('alone/x/en.json').stderr, /No translations beside alone\/x\/en\.json/);
  assert.match(p.cli('l/none.json').stderr, /Cannot find l\/none\.json/);
});
