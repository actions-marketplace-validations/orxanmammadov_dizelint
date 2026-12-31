import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../lib/check.js';
import { fixAll } from '../lib/fix.js';
import { renameIn } from '../lib/rename.js';
import { removeExtra, write, writeAll } from '../lib/write.js';

// PrimeLocale has the language above the texts of each JSON file.
const json = value => JSON.stringify(value, null, 2) + '\n';
const options = { format: 'json', sourceLocale: 'en', locale: 'tr' };
const source = json({ en: { a: 'Hi {name}', b: 'Save', c: { d: 'Close' } } });
const codes = (target, own = options, from = source) => check(from, target, own).issues.map(issue => issue.code + ' ' + issue.pointer);

test('the language at the top of a JSON, JavaScript or PHP file is no key', () => {
  assert.deepEqual(codes(json({ tr: { a: 'Selam {ad}', b: 'Kaydet' } })), ['placeholder /a', 'missing /c/d']);
  assert.deepEqual(codes(json({ 'tr-TR': { a: 'Selam {name}', b: 'Kaydet', c: { d: 'Kapat' } } })), []);
  assert.deepEqual(codes("export default { tr: { a: 'Selam', b: 'Kaydet' } }", { ...options, format: 'js' }, "export default { en: { a: 'Hi {name}', b: 'Save' } }"), ['placeholder /a']);
  assert.deepEqual(codes("<?php return ['tr' => ['a' => 'Selam']];", { ...options, format: 'php' }, "<?php return ['en' => ['a' => 'Hi :name']];"), ['placeholder /a']);
});
test('a key that only looks like a language stays', () => {
  assert.deepEqual(codes(json({ en: { a: 'İngilizce' } }), options, json({ en: { a: 'English' } })), []);
  assert.deepEqual(codes(json({ it: { a: 'O' } }), options, json({ it: { a: 'It' } })), []);
  assert.deepEqual(codes(json({ a: 'Selam {name}' })), ['missing /en/a', 'missing /en/b', 'missing /en/c/d', 'extra /a']);
  assert.deepEqual(codes(json({ tr: { a: 'x' } }), { format: 'json' }), ['missing /en/a', 'missing /en/b', 'missing /en/c/d', 'extra /tr']);
});
test('changes stay below the language', () => {
  const target = json({ tr: { a: 'Selam {ad}', b: 'Kaydet', x: 'Fazla' } });
  assert.deepEqual(JSON.parse(write(source, target, options, ['c', 'd'], 'Kapat')).tr.c, { d: 'Kapat' });
  assert.deepEqual(JSON.parse(writeAll(source, target, options, [[['b'], 'Sakla'], [['c', 'd'], 'Kapat']]).text), { tr: { a: 'Selam {ad}', b: 'Sakla', x: 'Fazla', c: { d: 'Kapat' } } });
  assert.deepEqual(JSON.parse(fixAll(source, target, options).text), { tr: { a: 'Selam {name}', b: 'Kaydet', x: 'Fazla' } });
  assert.deepEqual(JSON.parse(removeExtra(source, target, options).text), { tr: { a: 'Selam {ad}', b: 'Kaydet' } });
  assert.deepEqual(JSON.parse(write(source, '{}', options, ['b'], 'Kaydet')), { tr: { b: 'Kaydet' } });
  const own = { ...options, sourceLocale: 'tr' };
  assert.deepEqual(JSON.parse(renameIn(target, own, ['b'], ['save'])), { tr: { a: 'Selam {ad}', save: 'Kaydet', x: 'Fazla' } });
  assert.deepEqual(JSON.parse(renameIn(target, own, ['b'], ['g', 'save'])), { tr: { a: 'Selam {ad}', x: 'Fazla', g: { save: 'Kaydet' } } });
});
