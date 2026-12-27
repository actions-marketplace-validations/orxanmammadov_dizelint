import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { edit } from '../lib/edit.js';
import { findUses, swiftTexts, withoutValues } from '../lib/usage.js';

const cli = fileURLToPath(new URL('../bin/dizelint.js', import.meta.url));
function project(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'dizelint-unused-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  return { root, write: (path, text) => writeFileSync(join(root, path), text), read: path => readFileSync(join(root, path), 'utf8'), run: (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, npm_command: '' } }) };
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
test('the Git history tells what the code used once', t => {
  const p = project(t, { 'l/en.json': en, 'l/ru.json': ru, 'src/a.js': "t('title'); t('cart.total'); t('cart.gone')", 'src/old/de.js': "export default { 'old.a': 'x' }" });
  const git = (...args) => { const { status, stderr } = spawnSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: p.root, encoding: 'utf8' }); assert.equal(status, 0, stderr); };
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'one');
  p.write('src/a.js', "t('title'); t('cart.total')"); p.write('src/old/de.js', '');
  git('commit', '-qam', 'two');
  const { stdout } = p.run('unused');
  assert.match(stdout, /used these once and stopped:\n.*cart\.gone.*\n {6}until \d{4}-\d\d-\d\d, [0-9a-f]+ src\/a\.js\n\nNo use found/);
  // A language file is no code.
  assert.match(stdout, /something else may ask for these:\n.*old\.a/);
  assert.match(p.run('unused', '--sure').stdout, /1 of 7 texts/);
  assert.match(p.run('unused', '--remove', '--sure').stderr, /removed 1 texts from 2 files/);
  assert.deepEqual(Object.keys(JSON.parse(p.read('l/en.json')).cart), ['total']);
  assert.equal(Object.keys(JSON.parse(p.read('l/ru.json')).old).length, 1);
});
test('--sure without a history removes nothing', t => {
  const p = project(t, { 'l/en.json': en, 'l/ru.json': ru, 'src/a.js': "t('title'); t('cart.total')" });
  const result = p.run('unused', '--remove', '--sure');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /needs the Git history/);
  assert.equal(p.read('l/en.json'), en);
});
test('a group goes with its last text', t => {
  const p = project(t, { 'l/en.yml': 'en:\n  a: A\n  rss:\n    tag: Tag\n    all: All\n', 'l/lt.yml': 'lt:\n  a: B\n  rss:\n    tag: Tagas\n', 'a.rb': "t('a'); t('rss.all')" });
  const result = p.run('unused', '--remove');
  assert.doesNotMatch(result.stderr, /by hand/);
  assert.equal(p.read('l/en.yml'), 'en:\n  a: A\n  rss:\n    all: All\n');
  assert.equal(p.read('l/lt.yml'), 'lt:\n  a: B\n');
});
test('removes a text of a string catalog with all of its languages', t => {
  const entry = (key, text) => '    ' + JSON.stringify(key) + ' : {\n      "localizations" : {\n        "de" : {\n          "stringUnit" : {\n            "state" : "translated",\n            "value" : ' + JSON.stringify(text) + '\n          }\n        }\n      }\n    }';
  const file = (...entries) => '{\n  "sourceLanguage" : "en",\n  "strings" : {\n' + entries.join(',\n') + '\n  },\n  "version" : "1.0"\n}\n';
  const used = [entry('%1$lld of %2$@', '%1$lld von %2$@'), entry('Save', 'Sichern')];
  const p = project(t, { 'App/Localizable.xcstrings': file(used[0], entry('Old one', 'Alt'), used[1], entry('Last', 'Letzte')), 'App/A.swift': 'Text("\\(items.filter { $0 == "a)" }.count) of \\(name ?? "none")"); Text("Save")' });
  assert.match(p.run('unused').stdout, /2 of 4 texts are not used by the code, with 2 translations in 1 languages/);
  assert.match(p.run('unused', '--remove').stderr, /removed 2 texts from 1 files/);
  assert.equal(p.read('App/Localizable.xcstrings'), file(...used));
});
test('reads the texts in Swift code', () => {
  assert.deepEqual(swiftTexts('Text("a \\(b ? "c" : "d \\(e)") f\\n") // "x\nlet y = """\n  one\n  two \\(z)\n  """'), ['c', 'd \u0001', 'a \u0001 f\n', 'one\ntwo \u0001']);
  assert.equal(withoutValues('%1$lld of %@, 50%% off, %.2f'), '\u0001 of \u0001, 50% off, \u0001');
});
test('a list of records is data, not a catalog', () => {
  const uses = findUses(new Map([['a.py', "read('units'); x = 'dash'; t('cart.title')"], ['b.js', "t('k+-badge', 'profile')"]]));
  const node = object => typeof object === 'string' ? { type: 'string', value: object } : { type: 'object', items: new Map(Object.entries(object).map(([key, value]) => [key, node(value)])) };
  const units = Object.fromEntries(['dash', 'cup', 'gram', 'pinch', 'liter', 'spoon', 'pack', 'bunch', 'clove', 'piece'].map(key => [key, { name: key, description: '', plural: key + 's' }]));
  assert.ok(uses.isData('units/en.json', node(units)));
  assert.ok(uses.isData('dateTimeFormats/en.json', node({ short: { year: 'numeric' } })));
  assert.ok(!uses.isData('l/en.json', node({ cart: { title: 'a' }, shop: { title: 'b' }, page: { title: 'c' }, user: { title: 'd' } })));
});
test('knows keys below a prefix', () => {
  const uses = findUses(new Map([['a.tsx', "defineMessages('components.Card', { title: 'Card' }); useTranslations('profile'); t('k+-badge')"]]));
  assert.ok(uses.use(['components.Card.title'], 'l/en.json'));
  assert.ok(uses.use(['components', 'Card', 'title'], 'l/en.json'));
  assert.ok(uses.use(['profile', 'k+-badge'], 'l/en.json'));
  assert.equal(uses.use(['other', 'k+-badge'], 'l/en.json'), undefined);
});
test('names the places that ask for a text by a value', () => {
  const places = (path, text) => findUses(new Map([[path, text]])).places.map(place => place.line + ' ' + place.text);
  assert.deepEqual(places('a.vue', "const t = (key) => key\nfunction t(key) {}\nt('a')\n$t(res.msg)\nt(on ? 'a' : 'b')\nt(`x.${y}`)\nt(LABELS[error.code], { n })"), ['4 $t(res.msg', '7 t(LABELS[error.code]']);
  assert.deepEqual(places('a.js', 'context.translate(x, y); context.translate(dx)'), []);
  assert.deepEqual(places('a.js', "i18n.translate('title'); i18n.translate(error)"), ['1 translate(error']);
  assert.deepEqual(places('A.kt', 'getString(R.string.a)\nresources.getIdentifier(name, "string", p)'), ['2 getIdentifier(name']);
});
test('an Android app that asks for nothing by a name has only leftovers', t => {
  const xml = '<resources>\n    <string name="used">A</string>\n    <string name="gone">B</string>\n    <string name="google_app_id">1</string>\n</resources>\n';
  const p = project(t, { 'app/src/main/res/values/strings.xml': xml, 'app/src/main/res/values-tr/strings.xml': xml, 'app/src/main/java/A.kt': 'getString(R.string.used)' });
  assert.match(p.run('unused').stdout, /never used these[^]*gone[^]*1 of 3 texts/);
  assert.match(p.run('unused', '--sure', '--remove').stderr, /removed 1 texts from 2 files/);
});
test('removes numbers as PHP keys', t => {
  const p = project(t, { 'lang/en/codes.php': "<?php\n\nreturn [\n    200 => 'OK',\n    404 => 'Lost',\n    'a' => 'A',\n];\n", 'lang/de/codes.php': "<?php\n\nreturn [\n    200 => 'Gut',\n    404 => 'Weg',\n    'a' => 'A',\n];\n", 'a.php': "<?php __('codes.200'); __('codes.a');" });
  assert.doesNotMatch(p.run('unused', '--remove').stderr, /by hand/);
  assert.equal(p.read('lang/de/codes.php'), "<?php\n\nreturn [\n    200 => 'Gut',\n    'a' => 'A',\n];\n");
});
