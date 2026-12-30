import test from 'node:test';
import assert from 'node:assert/strict';
import { check, localeOf } from '../lib/check.js';
import { isCatalogPath } from '../lib/pairs.js';
import { findUses } from '../lib/usage.js';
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
test('conditions of Angular are no texts', () => {
  const page = '<p>@if (can({ id: row.id, name: row.name }) && open(x)) { <b>Delete this row</b> }</p>{{ x }}';
  assert.deepEqual(readTexts('a.component.html', page).map(text => text.text ?? text.value), ['Delete this row']);
});
