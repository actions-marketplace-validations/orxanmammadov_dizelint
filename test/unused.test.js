import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { edit } from '../lib/edit.js';
import { findUses } from '../lib/usage.js';

const cli = fileURLToPath(new URL('../bin/dizelint.js', import.meta.url));
function project(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'dizelint-unused-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  return { read: path => readFileSync(join(root, path), 'utf8'), run: (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, npm_command: '' } }) };
}
const en = '{\n  "title": "Shop",\n  "old": {\n    "a": "First",\n    "b": "Second"\n  },\n  "cart": {\n    "gone": "Gone",\n    "total": "Total"\n  },\n  "day_one": "{{count}} day",\n  "day_other": "{{count}} days"\n}\n';
const ru = '{\n  "title": "Магазин",\n  "old": {\n    "a": "Первый"\n  },\n  "cart": {\n    "gone": "Нет",\n    "total": "Итого",\n    "own": "Своё"\n  },\n  "day_one": "{{count}} день",\n  "day_few": "{{count}} дня",\n  "day_many": "{{count}} дней",\n  "day_other": "{{count}} дня"\n}\n';

test('unused lists the texts that no code uses, and changes nothing', t => {
  const p = project(t, { 'l/en.json': en, 'l/ru.json': ru, 'src/a.js': "t('title'); t('cart.total')" });
  const result = p.run('unused');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /l\/en\.json:4 {2}old\.a {2}"First"/);
  assert.match(result.stdout, /l\/en\.json:8 {2}cart\.gone {2}"Gone"/);
  assert.doesNotMatch(result.stdout, /title|cart\.total/);
  assert.match(result.stdout, /5 of 7 texts are not used by the code, with 4 translations in 1 languages/);
  assert.equal(p.read('l/en.json'), en);
  assert.equal(p.run('unused', '--strict').status, 1);
  assert.deepEqual(JSON.parse(p.run('unused', '--format', 'json').stdout)[0].unused.map(text => text.pointer), ['/old/a', '/old/b', '/cart/gone', '/day_one', '/day_other']);
});
test('--remove takes them out of every language', t => {
  const p = project(t, { 'l/en.json': en, 'l/ru.json': ru, 'src/a.js': "t('title'); t('cart.total')" });
  const result = p.run('unused', '--remove');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /removed 5 texts from 2 files\./);
  assert.equal(p.read('l/en.json'), '{\n  "title": "Shop",\n  "cart": {\n    "total": "Total"\n  }\n}\n');
  // Other keys that only the translation has are not part of this.
  assert.equal(p.read('l/ru.json'), '{\n  "title": "Магазин",\n  "cart": {\n    "total": "Итого",\n    "own": "Своё"\n  }\n}\n');
  assert.match(p.run('unused').stdout, /0 of 2 texts/);
});
test('--keep and the settings protect texts', t => {
  const p = project(t, { 'l/en.json': en, 'l/ru.json': ru, 'src/a.js': "t('title')", 'dizelint.config.json': '{"folders":["l"],"keep":["old.*"],"code":["nowhere"]}' });
  const { stdout } = p.run('unused', '--keep', 'day*');
  assert.match(stdout, /2 of 7 texts/);
  assert.match(p.run('unused', '--code', 'none').stderr, /needs the code/);
  assert.match(p.run('--remove').stderr, /belongs to "unused"/);
});
test('it stops when the code is somewhere else', t => {
  const many = JSON.stringify(Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['key_' + i, 'Text ' + i])));
  const p = project(t, { 'l/en.json': many, 'l/de.json': many, 'a.js': "t('key_1')" });
  const result = p.run('unused', '--remove');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /uses only 1 of 30 texts/);
  assert.equal(p.read('l/en.json'), many);
});
test('works for Android files', t => {
  const xml = (a, b) => '<resources>\n    <string name="used">' + a + '</string>\n    <string name="gone">' + b + '</string>\n</resources>\n';
  const p = project(t, { 'app/src/main/res/values/strings.xml': xml('A', 'B'), 'app/src/main/res/values-tr/strings.xml': xml('C', 'D'), 'app/src/main/java/A.kt': 'getString(R.string.used)' });
  assert.equal(p.run('unused', '--remove').status, 0);
  for (const [folder, text] of [['values', 'A'], ['values-tr', 'C']]) assert.equal(p.read('app/src/main/res/' + folder + '/strings.xml'), '<resources>\n    <string name="used">' + text + '</string>\n</resources>\n');
});
test('sees texts in templates, broken lines, sentences and scopes', () => {
  const used = (file, text, ...path) => findUses(new Map([[file, text]])).use(path, 'l/en.json') !== undefined;
  assert.ok(used('a.html', '<b>${LabelForced}</b>', 'LabelForced'));
  assert.ok(!used('a.js', 'x = `${LabelForced}`', 'LabelForced'));
  assert.ok(used('a.tsx', '<Trans>\n  Read the <Link>user&apos;s guide</Link>\n  first\n</Trans>', "Read the <2>user's guide</2> first"));
  assert.ok(used('a.tsx', '<Trans>\n  This cannot\n  be undone.\n</Trans>', 'This cannot be undone.'));
  assert.ok(!used('a.tsx', '<Trans>\n  This can\n  be undone.\n</Trans>', 'This cannot be undone.'));
  assert.ok(used('a.js', "ok({ msg: 'Saved.' })", 'Saved.'));
  assert.ok(used('a.haml', "= t(name, scope: 'admin.roles')", 'admin', 'roles', 'owner'));
  assert.ok(used('a.rb', 'I18n.t(name, scope: [:admin, :roles])', 'admin', 'roles', 'owner'));
});
test('removing a key keeps the lines around it', () => {
  const text = '{\n  "a": 1,\n  "b": {\n    "c": 2\n  },\n  "d": 3\n}';
  assert.equal(edit(text, ['a']), '{\n  "b": {\n    "c": 2\n  },\n  "d": 3\n}');
  assert.equal(edit(text, ['b']), '{\n  "a": 1,\n  "d": 3\n}');
  assert.equal(edit(text, ['d']), '{\n  "a": 1,\n  "b": {\n    "c": 2\n  }\n}');
  assert.equal(edit(text, ['b', 'c']), '{\n  "a": 1,\n  "b": {},\n  "d": 3\n}');
  assert.equal(edit('{"a":1,"b":2}', ['a']), '{"b":2}');
});
