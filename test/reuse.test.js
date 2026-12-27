import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { check } from '../lib/check.js';
import { reusable } from '../lib/reuse.js';

const cli = resolve('bin/dizelint.js');
const found = (files, options) => reusable(files.map(([sourceText, targetText], i) => {
  const own = { format: 'json', syntax: 'auto', sourceLocale: 'en', locale: 'tr', ...options };
  return { source: i + 's', target: i + 't', sourceText, targetText, options: own, issues: check(sourceText, targetText, own).issues };
}), 'tr').map(({ file, key, translation }) => [file, key, translation]);
const json = (...values) => values.map(value => JSON.stringify(value));

test('finds the translation of the same text in any file', () => {
  assert.deepEqual(found([json({ a: 'Cancel', b: 'Cancel', c: { d: 'Hi {name}' } }, { a: 'Vazgeç', b: '' }), json({ x: 'Hi {name}', y: 'Please try again', z: 'Please try again' }, { x: 'Selam {name}', y: 'Please try again', z: 'Yeniden dene' })]),
    [['0t', '/b', 'Vazgeç'], ['0t', '/c/d', 'Selam {name}'], ['1t', '/y', 'Yeniden dene']]);
});
test('leaves out what a person has to decide', () => {
  // Two translations, a broken one, a copy, other letters and plural forms.
  assert.deepEqual(found([json({ a: 'Open', b: 'Open', c: 'Open' }, { a: 'Aç', b: 'Açık' })]), []);
  assert.deepEqual(found([json({ a: 'Hi {name}', b: 'Hi {name}' }, { a: 'Selam {ad}' })]), []);
  assert.deepEqual(found([json({ a: 'Email', b: 'Email', c: 'open', d: 'Open' }, { a: 'Email', c: 'açık' })]), []);
  assert.deepEqual(found([json({ a_one: 'Item', a_other: 'Items', b: 'Item', c: 'Items' }, { a_one: 'Öğe', a_other: 'Öğe' })]), []);
  const po = text => 'msgid ""\nmsgstr "Content-Type: text/plain; charset=UTF-8\\n"\n\n' + text;
  assert.deepEqual(found([[po('msgid "May"\nmsgstr "Mayıs"\n'), po('msgid "May"\nmsgstr "Mayıs"\n')], [po('msgctxt "verb"\nmsgid "May"\nmsgstr ""\n'), po('msgctxt "verb"\nmsgid "May"\nmsgstr ""\n')]], { format: 'po' }), []);
});
test('fill writes the texts and nothing else', () => {
  const folder = mkdtempSync(join(tmpdir(), 'dizelint-')), run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: folder, encoding: 'utf8' });
  try {
    mkdirSync(join(folder, 'locales'));
    const put = (name, value) => writeFileSync(join(folder, 'locales', name), value), get = name => readFileSync(join(folder, 'locales', name), 'utf8');
    put('en.json', '{\n  "a": "Cancel",\n  "b": "Cancel",\n  "c": "Other"\n}\n');
    put('tr.json', '{\n  "a": "Vazgeç"\n}\n');
    put('de.json', '{\n  "a": "Abbrechen",\n  "b": ""\n}\n');
    assert.match(run().stdout, /translation for 2 of them in another place[\s\S]*dizelint fill/);
    assert.match(run('fill', 'tr').stdout, /^tr: 1 text in 1 file\n  "Cancel" → "Vazgeç"\n\nFilled in 1 text\./);
    assert.equal(get('tr.json'), '{\n  "a": "Vazgeç",\n  "b": "Vazgeç"\n}\n');
    assert.match(get('de.json'), /"b": ""/);
    assert.equal(run('fill').status, 0);
    assert.equal(get('de.json'), '{\n  "a": "Abbrechen",\n  "b": "Abbrechen"\n}\n');
    assert.match(run('fill').stdout, /^Nothing to fill in/);
    assert.match(run('fill', 'xx').stderr, /No language xx here/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
