import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, localeOf } from '../lib/check.js';
import { isCatalogPath } from '../lib/pairs.js';
import { findUses, isTest } from '../lib/usage.js';
import { readTexts } from '../lib/hardcoded.js';

const codes = (source, target, options) => check(JSON.stringify(source), JSON.stringify(target), options).issues.map(issue => issue.code);
const xml = text => '<resources><string name="a">' + text + '</string></resources>';

test('formats of i18next are no ICU messages', () => {
  assert.deepEqual(codes({ a: '{{value, number}}', b: '{{value, date}}' }, { a: '{{value, number}}', b: '{{value, date}}' }), []);
  assert.deepEqual(codes({ a: '{{value, number}}' }, { a: '{{valeur, number}}' }), ['placeholder']);
  assert.deepEqual(codes({ a: '{{value, date}}' }, { a: '{{value, date}' }), ['placeholder']);
  assert.deepEqual(codes({ a: '{n, plural, one {# day} other {# days}}' }, { a: '{n, plural, one {# gün}}' }), ['icu']);
});
test('suffixes behind a percent sign are no variables', () => {
  for (const [source, target] of [['Save {{percent}}%', 'Spóroljon {{percent}}%-ot'], ['Over ${max}%', 'Több mint ${max}%-os'], ['{count}% of it', '{count}%iga']])
    assert.deepEqual(codes({ a: source }, { a: target }), [], target);
  assert.deepEqual(codes({ a: '{name}: %d' }, { a: '{name}: ' }), ['placeholder']);
});
test('Android has no variables in double braces', () => {
  const run = (a, b) => check(xml(a), xml(b), { format: 'xml' }).issues;
  assert.deepEqual(run('The capital of {{Country}}', 'La capital de {{País}}'), []);
  const [issue] = run('%1$s is in {{Country}}', '%2$s está en {{País}}');
  assert.equal(issue.suggestion, '%1$s está en {{País}}');
});
test('explanations and number systems', () => {
  assert.deepEqual(codes({ a: 'Write it between ${ and }, as ${note.title}' }, { a: '写在 ${ 与 } 之间，如 ${note.title}' }), []);
  assert.deepEqual(codes({ a: 'Hexadecimal, 0 pad left' }, { a: '16進法、ゼロ詰め' }), []);
  assert.equal(localeOf('src/cn/app.json'), 'zh');
  assert.equal(localeOf('src/app.json'), undefined);
});
test('a variable may be printed more often', () => {
  assert.deepEqual(codes({ a: '{count} comment | {count} comments' }, { a: '{count} комментарий | {count} комментария | {count} комментариев' }), []);
  assert.deepEqual(codes({ a: '{count} comment | {count} comments' }, { a: '{count} 件' }), []);
  assert.deepEqual(codes({ a: '{from} to {to}' }, { a: '{from} – {from}' }), ['placeholder']);
  assert.deepEqual(codes({ a: '%s and %s' }, { a: '%s' }), ['placeholder']);
  assert.deepEqual(codes({ a: '%s' }, { a: '%s %s' }), ['placeholder']);
});
test('discounts and examples', () => {
  assert.deepEqual(codes({ a: 'Get 10% off' }, { a: '享受 9 折 优惠' }), []);
  assert.deepEqual(codes({ a: 'Get 10% off' }, { a: '享受 8 折 优惠' }), ['number']);
  assert.deepEqual(codes({ a: 'Eg: 11901 or so' }, { a: 'Например: 1000' }), []);
});
test('one to one is a hundred percent', () => {
  assert.deepEqual(codes({ a: 'It may not match 1:1' }, { a: 'Potser no coincideix al 100%' }), []);
  assert.deepEqual(codes({ a: 'It may not match 1:1' }, { a: 'Potser no coincideix al 90%' }), ['number']);
});
test('knows the files and keys of slang', () => {
  assert.equal(isCatalogPath('i18n/_missing_translations_tr.json'), false);
  assert.equal(isCatalogPath('i18n/_unused_translations.json'), false);
  const source = { days: { 'left(plural, param=n)': { one: '1 day', other: '{n} days' }, '@left': 'Shown at 12' } };
  assert.deepEqual(codes(source, { days: { 'left(plural, param=n)': { one: '1 gün', other: '{n} gün' }, '@left': '15 iken' } }), []);
  const uses = findUses([['app.dart', 'final list = t.news.changes; t.time.left(n: 2); show(t.time.all)']], ['"@:.hours"']);
  assert.ok(uses.use(['news', 'changes(interface=News)', 'first', 0], 'i18n/en.json'));
  assert.ok(uses.use(['time', 'left(plural, param=n)', 'other'], 'i18n/en.json'));
  assert.ok(uses.use(['time', 'hours'], 'i18n/en.json'));
  assert.equal(uses.use(['news', 'title'], 'i18n/en.json'), undefined);
});
test('finds a translated link to another text', () => {
  const { issues: [issue] } = check('{"a":"@:general.off"}', '{"a":"@: செனரல்"}');
  assert.equal(issue.suggestion, '@:general.off');
  assert.deepEqual(codes({ a: '@:general.off' }, { a: 'Kapalı' }), []);
  const texts = { general: { off: 'Off', 'on(rich)': 'On' }, a: '@:general.off' }, link = a => codes(texts, { general: { off: 'Kapalı', 'on(rich)': 'Açık' }, a });
  for (const text of ['@:general.on', '@:general.off.', '@:general.off / @:general.on', 'Kapalı']) assert.deepEqual(link(text), [], text);
  for (const text of ['@: general.off', '@:general.of', '@:genel.kapalı', '@:general.off @:general.açık']) assert.deepEqual(link(text), ['placeholder'], text);
  assert.deepEqual(codes({ a: '@:other.off' }, { a: '@:other.on' }), []);
});
test('scopes, views and e-mails of Rails', () => {
  const uses = findUses([['app/mailers/order_mailer.rb', 'def confirm(order)\nend'], ['app/a.rb', "I18n.t(:head, scope: i18n_scope)\nt(kind, scope: :shop)\nget '/later/' + id\nscope = 'admin.sells'\nt(s, scope:)"], ['app/views/b.haml', "= t('.kinds.' + type)"]]);
  const used = key => uses.use(key.split('.'), 'config/locales/en.yml') !== undefined;
  for (const key of ['order_mailer.confirm.subject', 'my.dialog.head', 'shop.tax', 'admin.sells.none', 'admin.b.kinds.x']) assert.ok(used(key), key);
  for (const key of ['order_mailer.cancel.subject', 'my.dialog.foot', 'views.later.x', 'shop.deep.tax', 'admin.b.others.x']) assert.ok(!used(key), key);
});
test('parts of an address are no variables', () => {
  assert.deepEqual(codes({ a: 'See https://a.b/c' }, { a: 'Siehe https://a.b/l%C3%B6schen' }), []);
  assert.deepEqual(codes({ a: 'Up %20%' }, { a: 'Up' }), []);
});
test('JavaFX, stories, other languages and bundles', () => {
  const uses = findUses([['main.fxml', '<Label text="%cart.title"/><Label text="%close"/>'], ['lang/en-x-pirate/web.php', "<?php\nreturn ['hello' => 'Ahoy', 'bye' => 'Arr'];"], ['redoc.js', 't(e);' + 'x'.repeat(5000)]]);
  assert.ok(uses.use(['cart.title'], 'strings.properties'));
  assert.ok(uses.use(['close'], 'strings.properties'));
  assert.equal(uses.use(['hello'], 'lang/en/web.php'), undefined);
  assert.deepEqual(uses.places, []);
  for (const path of ['label/stories.tsx', 'Input.story.vue', 'a.stories.ts', 'b_test.go']) assert.ok(isTest(path), path);
  for (const path of ['src/history.ts', 'src/user-stories.ts.md', 'latest.js']) assert.ok(!isTest(path), path);
});
test('conditions of Angular are no texts', () => {
  const page = '<p>@if (can({ id: row.id, name: row.name }) && open(x)) { <b>Delete this row</b> }</p>{{ x }}';
  assert.deepEqual(readTexts('a.component.html', page).map(text => text.text ?? text.value), ['Delete this row']);
});
test('a missing number or switch does not stop the first look', t => {
  const root = mkdtempSync(join(tmpdir(), 'dizelint-number-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'l'));
  writeFileSync(join(root, 'l/en.json'), JSON.stringify({ day: 0, after: false, none: null, list: ['a'], a: 'Yes', b: 'Yes' }));
  writeFileSync(join(root, 'l/tr.json'), JSON.stringify({ a: 'Evet' }));
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/dizelint.js', import.meta.url)), ...args], { cwd: root, encoding: 'utf8' });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /a translation for 1 of them/);
  assert.equal(run('fill').status, 0);
  assert.equal(JSON.parse(readFileSync(join(root, 'l/tr.json'), 'utf8')).b, 'Evet');
  const sheet = run('export', 'tr');
  assert.equal(sheet.status, 0, sheet.stderr);
});
test('one game needs no number, whatever its variable is called', () => {
  const source = { a_one: '{{formattedCount}} game', a_other: '{{formattedCount}} games', b_one: '{{number}} new', b_other: '{{number}} new' };
  const arabic = { a_zero: 'لا مباريات', a_one: 'مباراة واحدة', a_two: 'مباراتان', a_few: '{{formattedCount}} مباريات', a_many: '{{formattedCount}} مباراة', a_other: '{{formattedCount}} مباراة', b_zero: 'لا', b_one: 'واحدة', b_two: 'اثنتان', b_few: '{{number}} جديدة', b_many: '{{number}} جديدة', b_other: 'جديدة' };
  assert.deepEqual(check(JSON.stringify(source), JSON.stringify(arabic), { sourceLocale: 'en', locale: 'ar' }).issues.map(i => i.code + i.pointer), ['placeholder/b_other']);
  const named = { a_one: '{{name}} has a game', a_other: '{{name}} has games' };
  assert.deepEqual(codes(named, { a_one: 'x', a_other: '{{name}} y' }), ['placeholder']);
});
