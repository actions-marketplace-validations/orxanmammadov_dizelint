import test from 'node:test';
import assert from 'node:assert/strict';
import { check, localeOf } from '../lib/check.js';

const run = (source, target, locale) => check(JSON.stringify(source), JSON.stringify(target), { locale }).issues;
const codes = (...args) => run(...args).map(i => i.code + ' ' + i.pointer);
const en = { day_one: '{{count}} day', day_other: '{{count}} days' };

test('reads the locale from common file layouts', () => {
  for (const [path, locale] of [['tr.json', 'tr'], ['messages.az.json', 'az'], ['locales/pt_BR/common.json', 'pt-BR'],
    ['app_ru.json', 'ru'], ['C:\\x\\zh-CN.json', 'zh-CN'], ['i18n/ar/log-in.json', 'ar'], ['common.json', undefined], ['', undefined]]) {
    assert.equal(localeOf(path), locale, path);
  }
});
test('languages without a singular do not miss it', () => {
  assert.deepEqual(codes(en, { day_other: '{{count}}日' }, 'ja'), []);
  assert.deepEqual(codes(en, { day_other: '{{count}}日' }), ['missing /day_one']);
  assert.deepEqual(codes(en, { day_other: '{{count}} gün' }, 'tr'), ['missing /day_one']);
  assert.deepEqual(codes(en, {}, 'ja'), ['missing /day_one', 'missing /day_other'].slice(1));
});
test('extra categories are compared with the other form', () => {
  const ru = { day_one: '{{count}} день', day_few: '{{count}} дня', day_many: '{{count}} дней', day_other: '{{count}} дня' };
  assert.deepEqual(codes(en, ru, 'ru'), []);
  assert.deepEqual(codes(en, { ...ru, day_few: '{{sayı}} дня' }, 'ru'), ['placeholder /day_few']);
  assert.deepEqual(codes(en, { ...en, day_few: '{{count}} gün' }, 'tr'), ['extra /day_few']);
});
test('a category used by whole numbers is required', () => {
  const [issue] = run(en, { day_one: '{{count}} dzień', day_few: '{{count}} dni', day_other: '{{count}} dnia' }, 'pl');
  assert.deepEqual([issue.code, issue.category, issue.severity], ['plural', 'many', 'warning']);
  assert.deepEqual(codes(en, { day_one: '{{count}} día', day_other: '{{count}} días' }, 'es'), []);
  assert.deepEqual(codes({ and_other: 'and {{count}} others' }, { and_other: 've {{count}} kişi' }, 'tr'), []);
});
test('the count may be spelled out only where the form means one number', () => {
  assert.deepEqual(codes(en, { day_one: 'bir gün', day_other: '{{count}} gün' }, 'tr'), []);
  assert.deepEqual(codes(en, { day_one: 'один день', day_few: '{{count}} дня', day_many: '{{count}} дней', day_other: '{{count}} дня' }, 'ru'),
    ['placeholder /day_one']);
  assert.deepEqual(codes(en, { day_one: '{{count}} gün', day_other: 'günler' }, 'tr'), ['placeholder /day_other']);
  assert.deepEqual(codes({ ...en, day_one: 'one day' }, { day_one: '{{count}} gün', day_other: '{{count}} gün' }, 'tr'), []);
  assert.deepEqual(codes({ d_one: '{{name}}: {{count}}', d_other: '{{name}}: {{count}}' }, { d_one: 'bir', d_other: '{{name}}: {{count}}' }, 'tr'), ['placeholder /d_one']);
});
test('a form that the language never uses may spell out the number', () => {
  assert.deepEqual(codes(en, { day_one: 'sehari', day_other: '{{count}} hari' }, 'id'), []);
});
test('nested and ordinal forms', () => {
  assert.deepEqual(codes({ d: { one: '%{count} day', other: '%{count} days' } }, { d: { other: '%{count}日' } }, 'ja'), []);
  assert.deepEqual(codes({ d: { one: 'One', other: 'Other', title: 'x' } }, { d: { other: 'O', title: 'x' } }, 'ja'), ['missing /d/one']);
  assert.deepEqual(codes({ p_ordinal_one: '{{count}}st', p_ordinal_two: '{{count}}nd', p_ordinal_other: '{{count}}th' }, { p_ordinal_other: '{{count}}.' }, 'tr'), []);
});
test('a name ending in _other is not a plural', () => {
  assert.deepEqual(codes({ close_other: 'Close others' }, { close_other: 'أغلق' }, 'ar'), []);
  assert.deepEqual(codes({ close_other: 'Close others' }, {}, 'ja'), ['missing /close_other']);
});
