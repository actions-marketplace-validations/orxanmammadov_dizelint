import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../lib/check.js';

const found = (source, target, options) => check(JSON.stringify(source), JSON.stringify(target), { locale: 'tr', ...options }).issues.filter(issue => issue.code === 'opposite').map(issue => [issue.pointer, issue.opposite, issue.severity]);

test('finds opposites with the same translation', () => {
  assert.deepEqual(found({ a: 'Hotkeys enabled.', b: 'Hotkeys disabled.', c: 'Paste column after', d: 'Paste column before' }, { a: 'Kısayollar kapalı.', b: 'Kısayollar kapalı.', c: 'Sonrasına yapıştır', d: 'Öncesine yapıştır' }),
    [['/a', 'Hotkeys disabled.', 'warning'], ['/b', 'Hotkeys enabled.', 'warning']]);
  assert.deepEqual(found({ a: { x: 'SHOW ALL' }, b: { y: 'HIDE ALL' } }, { a: { x: 'TÜMÜ' }, b: { y: 'TÜMÜ' } }).length, 2);
});
test('leaves other texts alone', () => {
  assert.deepEqual(found({ a: 'Download', b: 'Upload', c: 'Showcase', d: 'Hidecase' }, { a: 'Yükle', b: 'Yükle', c: 'Vitrin', d: 'Vitrin' }), []);
  assert.deepEqual(found({ a: 'Show', b: 'Hide' }, { a: 'Göster', b: 'Gizle' }), []);
  // Not translated yet, or not English.
  assert.deepEqual(found({ a: 'Show', b: 'Hide' }, { a: 'Show', b: 'Show' }), []);
  assert.deepEqual(found({ a: 'min', b: 'max' }, { a: 'x', b: 'x' }, { sourceLocale: 'de' }), []);
  assert.deepEqual(found({ a: 'Min', b: 'Max' }, { a: '–', b: '–' }), []);
});
