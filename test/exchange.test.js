import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { check } from '../lib/check.js';
import { applyRows, fromSheet, rowsFor, toSheet } from '../lib/exchange.js';
import { readSheets, writeSheet } from '../lib/sheet.js';
import { write } from '../lib/write.js';

const cli = resolve('bin/dizelint.js');
const rows = (sourceText, targetText, options) => rowsFor({ source: 's', target: 't', language: 'tr', sourceText, targetText, options: { syntax: 'auto', sourceLocale: 'en', locale: 'tr', ...options }, issues: check(sourceText, targetText, { sourceLocale: 'en', locale: 'tr', ...options }).issues });

test('a sheet keeps every text as it is', async () => {
  const texts = [['Key', 'a'], ['=1+1', ' spaces \n & <b> "q" ğ 😀'], ['_x000A_', '\u0007\r\n'], ['', '007']];
  assert.deepEqual(await readSheets(Buffer.concat(writeSheet(texts, [{ width: 9, style: 0 }, { width: 9, style: 1 }]))), [texts]);
  await assert.rejects(readSheets(Buffer.from('no')), /not an Excel file/);
  await assert.rejects(readSheets(Buffer.concat(writeSheet(texts, [{ width: 9, style: 0 }, { width: 9, style: 1 }])).subarray(400)), /Excel file/);
});
test('reads what Excel writes', async () => {
  // Excel compresses its files, shares texts, leaves out empty cells and moves nothing else.
  const parts = { 'xl/sharedStrings.xml': '<sst><si><t>Key</t></si><si><t>Translation</t></si><si><r><t>Sel</t></r><r><rPr/><t xml:space="preserve">am </t></r><rPh><t>x</t></rPh></si><si><t>Original</t></si><si><t>File</t></si><si><t>Language</t></si><si><t/></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c></row><row r="2" /><x:row r="3"><c r="A3" t="str"><f>"/a"</f><v>/a</v></c><c r="B3" s="1"/><c r="C3" t="s"><v>2</v></c><c r="D3"><v>5</v></c><c r="E3" t="e"><v>#NAME?</v></c><c r="F3" t="b"><v>1</v></c></x:row></sheetData></worksheet>' };
  const chunks = [], directory = [];
  let offset = 0;
  for (const [path, text] of Object.entries(parts)) {
    const name = Buffer.from(path), data = deflateRawSync(text), local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    chunks.push(local, name, data); directory.push(entry, name); offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(2, 10); end.writeUInt32LE(offset, 16);
  assert.deepEqual(await fromSheet(Buffer.concat([...chunks, ...directory, end])), [{ line: 3, original: '5', translation: 'Selam ', key: '/a', file: '', language: 'TRUE' }]);
});
test('the notes tell what a translator has to keep', () => {
  assert.deepEqual(rows('{"a":"Hi {{name}}","b":"Bye {x}","c":"{n, plural, one {# day} other {# days}}"}', '{"b":"Hoşça kal {y}"}', {}).rows.map(({ key, translation, note }) => [key, translation, note]),
    [['/a', '', 'Keep {{name}}'], ['/b', 'Hoşça kal {y}', 'Write {x} in place of {y}'], ['/c', '', 'Translate only the words inside the braces']]);
  assert.deepEqual(rows('{"d_one":"{{count}} day","d_other":"{{count}} days"}', '{"d_one":"{{count}} dzień","d_other":"{{count}} dnia"}', { locale: 'pl' }).rows.map(({ key, original, note }) => [key, original, note]),
    [['/d_few', '{{count}} days', 'For numbers such as 2, 3, 4, 22, 23. Keep {{count}}'], ['/d_many', '{{count}} days', 'For numbers such as 0, 5, 6, 7, 8. Keep {{count}}']]);
});
test('import refuses what would break the app', async () => {
  const pairs = [{ source: 'en.json', target: 'tr.json', locale: 'tr' }], files = { 'en.json': '{"a":"Hi {name}","b":["One"],"c":"New"}', 'tr.json': '{"b":["Bir"]}' };
  let line = 1;
  const row = (key, original, translation, file = 'tr.json') => ({ line: ++line, key, original, translation, file, language: 'tr' });
  const result = applyRows([row('/a', 'Hi {name}', 'Selam {ad}'), row('/b/0', 'One', 'Tek'), row('/c', 'Old', 'Eski'), row('/d', 'x', 'y'), row('/a', 'Hi {name}', 'x', '../../.bashrc'), row('/a', 'Hi {name}', '')], pairs, path => files[path]);
  assert.deepEqual(result.refused.map(({ key, reason }) => [key, reason]), [['/a', 'Write {name} in place of {ad}'], ['/c', 'the original text changed since the export'], ['/d', 'the original text is gone'], ['/a', 'this project has no file ../../.bashrc for tr']]);
  assert.deepEqual([result.done, result.same, [...result.files]], [1, 1, [['tr.json', '{"b":["Tek"]}']]]);
  const again = applyRows([row('/a', 'Hi {name}', 'Selam {name}'), row('/c', 'New', 'Yeni')], pairs, path => files[path]);
  assert.deepEqual([again.done, again.refused, JSON.parse(again.files.get('tr.json'))], [2, [], { b: ['Bir'], a: 'Selam {name}', c: 'Yeni' }]);
});
test('a new Rails file starts with its language', () => {
  const source = 'en:\n  a:\n    b: Hi\n    c: Bye\n', options = { format: 'yaml', locale: 'pt-BR', sourceLocale: 'en' }, first = write(source, '\n', options, ['a', 'b'], "D'água");
  assert.equal(first, "pt-BR:\n  a:\n    b: 'D''água'\n");
  assert.deepEqual(check(source, write(source, first, options, ['a', 'c'], 'Tchau'), options).issues, []);
  assert.equal(write('a: Hi\n', '', options, ['a'], 'Oi'), "a: 'Oi'\n");
});

test('export and import on the command line', async t => {
  const root = mkdtempSync(join(tmpdir(), 'dizelint-exchange-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const po = 'msgid ""\nmsgstr "Plural-Forms: nplurals=2; plural=n>1;\\n"\n\nmsgid "One file"\nmsgid_plural "%d files"\nmsgstr[0] ""\nmsgstr[1] ""\n';
  const files = { 'l/en/a.json': '{"hi":"Hi {{name}}","ok":"Fine"}', 'l/tr/a.json': '{"hi":"Selam {{ad}}","ok":"İyi"}', 'l/de/a.json': '{"hi":"Hallo {{name}}","ok":"Gut"}', 'l/en/b.json': '{"title":"New file"}', 'l/de/b.json': '{"title":"Neu"}', 'po/tr.po': po };
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' }), file = join(root, 'translations-tr.xlsx');
  const saved = run('export');
  assert.equal(saved.status, 0, saved.stderr);
  assert.match(saved.stdout, /de: nothing to translate\ntranslations-tr\.xlsx: 4 texts/);
  assert.match(run('export', 'tr').stderr, /already here/);
  assert.match(run('export', 'fr').stderr, /No language fr here/);
  assert.match(run('export', 'de-at').stderr, /No language de-at here/);
  const answers = { '/hi': 'Selam {{name}}', '/title': 'Yeni dosya', '/One file/msgstr[0]': '%d dosya', '/One file/msgstr[1]': 'dosyalar' };
  const filled = (await fromSheet(readFileSync(file))).map(row => ({ ...row, note: '', translation: answers[row.key] }));
  assert.deepEqual(filled.map(({ key, original }) => [key, original]), [['/hi', 'Hi {{name}}'], ['/title', 'New file'], ['/One file/msgstr[0]', '%d files'], ['/One file/msgstr[1]', '%d files']]);
  writeFileSync(file, Buffer.concat(toSheet(filled, 'tr')));
  const back = run('import', 'translations-tr.xlsx');
  assert.equal(back.status, 1);
  assert.match(back.stdout, /translations-tr\.xlsx:5 {2}\/One file\/msgstr\[1\] {2}Add %d\n.*3 texts written to 3 files, 0 empty or unchanged, 1 refused/);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'l/tr/b.json'), 'utf8')), { title: 'Yeni dosya' });
  assert.equal(readFileSync(join(root, 'po/tr.po'), 'utf8'), po.replace('msgstr[0] ""', 'msgstr[0] "%d dosya"'));
  assert.match(run('import').stderr, /Name the Excel file/);
  assert.match(run('import', 'l/en/a.json').stderr, /not an Excel file/);
  assert.ok(!existsSync(join(root, 'translations-de.xlsx')));
});
