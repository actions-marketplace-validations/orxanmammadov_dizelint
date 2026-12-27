import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, CatalogError, readPair } from '../lib/check.js';
import { emptyCatalog } from '../lib/check.js';
import { ManualEdit, pluralOutline, removeExtra, write } from '../lib/write.js';
import { zip } from '../lib/zip.js';

const forms = (type, values) => `\t\t<dict>\n\t\t\t<key>NSStringFormatSpecTypeKey</key>\n\t\t\t<string>NSStringPluralRuleType</string>\n\t\t\t<key>NSStringFormatValueTypeKey</key>\n\t\t\t<string>${type}</string>\n` +
  Object.entries(values).map(([k, v]) => `\t\t\t<key>${k}</key>\n\t\t\t<string>${v}</string>\n`).join('') + '\t\t</dict>\n';
const message = (key, text, variables) => `\t<key>${key}</key>\n\t<dict>\n\t\t<key>NSStringLocalizedFormatKey</key>\n\t\t<string>${text}</string>\n` +
  Object.entries(variables).map(([name, [type, values]]) => `\t\t<key>${name}</key>\n` + forms(type, values)).join('') + '\t</dict>\n';
const plist = (...messages) => '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n' + messages.join('') + '</dict>\n</plist>\n';
const options = locale => ({ format:'stringsdict', sourceLocale:'en', locale });
const found = (a, b, locale = 'tr') => check(plist(a), plist(b), options(locale)).issues.map(i => i.code + ' ' + i.pointer);

test('compares the finished sentences of .stringsdict files', () => {
  const en = message('k', '%1$#@files@ in %2$@', { files:['d', { one:'%d file', other:'%d files' }] });
  const tr = (text, values, type = 'd') => message('k', text, { dosya:[type, values] });
  assert.deepEqual(found(en, tr('%2$@: %1$#@dosya@', { one:'bir dosya', other:'%d dosya' })), []);
  assert.deepEqual(found(en, tr('%1$#@dosya@', { one:'%d dosya', other:'%d dosya' })), ['placeholder /k/dosya/one', 'placeholder /k/dosya/other']);
  assert.deepEqual(found(en, tr('%#@dosya@ %@', { other:'dosya' })), ['placeholder /k/dosya/other']);
  assert.deepEqual(found(en, tr('%1$#@dosya@', { one:'', other:'%d dosya %2$@' })), ['blank /k/dosya/one']);
  assert.deepEqual(found(en, message('k', '%d dosya %@', {})), []);
  assert.deepEqual(found(en, message('x', 'x', {})), ['missing /k', 'extra /x']);
  assert.deepEqual(found(en, en), ['untranslated /k']);
});
test('knows which plural forms a language needs', () => {
  const en = message('k', '%#@n@', { n:['d', { one:'%d file', other:'%d files' }] });
  assert.deepEqual(found(en, message('k', '%#@n@', { n:['d', { one:'%d plik', other:'%d pliku' }] }), 'pl'), ['plural /k/n/few', 'plural /k/n/many']);
  // In Russian "one" is also 21.
  assert.deepEqual(found(en, message('k', '%#@n@', { n:['d', { one:'файл', few:'%d файла', many:'%d файлов', other:'%d файла' }] }), 'ru'), ['placeholder /k/n/one']);
  // The source may choose a form without printing the number.
  const silent = message('k', '%#@n@', { n:['d', { one:'a file', other:'files' }] });
  assert.deepEqual(found(silent, message('k', '%#@n@', { n:['d', { other:'%d dosya' }] })), []);
});
test('changes, adds and removes texts without touching the rest', () => {
  const en = plist(message('k', '%#@n@', { n:['d', { one:'%d file', other:'%d files' }] }));
  const pl = (values, ...more) => plist(message('k', '%#@n@', { n:['d', values] }), ...more);
  const old = pl({ one:'%d plik', other:'x' }, message('old', 'y', {}));
  assert.equal(write(en, old, options('pl'), ['k', 'n', 'other'], '%d < &'), pl({ one:'%d plik', other:'%d &lt; &amp;' }, message('old', 'y', {})));
  assert.equal(write(en, old, options('pl'), ['k', 'n', 'few'], '%d pliki'), pl({ one:'%d plik', few:'%d pliki', other:'x' }, message('old', 'y', {})));
  assert.throws(() => write(en, old, options('pl'), ['k'], 'x'), ManualEdit);
  assert.deepEqual(removeExtra(en, old, options('pl')), { text:pl({ one:'%d plik', other:'x' }), count:1, left:0, kept:[] });
});
test('adds a new text with all its plural forms', () => {
  const first = message('a', '%#@n@', { n:['d', { one:'x', other:'%d' }] }), last = message('z', '%#@n@', { n:['d', { one:'x', other:'%d' }] });
  const en = plist(first, message('k', '%#@files@ in %@', { files:['ld', { one:'%ld file', other:'%ld files' }] }), last);
  assert.deepEqual(pluralOutline(en, plist(), options('pl'), ['k']), { text:'%#@files@ in %@', variables:[{ name:'files', number:'%ld', forms:['one', 'few', 'many', 'other'],
    source:{ one:'%ld file', few:'%ld files', many:'%ld files', other:'%ld files' } }] });
  assert.equal(pluralOutline(en, en, options('tr'), ['k']), null);
  const value = { text:'%#@files@ & %@', variables:{ files:{ one:'%ld dosya', other:'%ld dosya' } } }, made = message('k', '%#@files@ &amp; %@', { files:['ld', value.variables.files] });
  const add = target => write(en, target, options('tr'), ['k'], value);
  assert.equal(add(plist(first, last)), plist(first, made, last));
  assert.equal(add(plist(first)), plist(first, made));
  assert.equal(add(plist(first, last).replaceAll('\n', '\r\n')), plist(first, made, last).replaceAll('\n', '\r\n'));
  assert.equal(add(plist()), plist(made));
  assert.deepEqual(check(en, add(emptyCatalog.stringsdict), options('tr')).issues.map(i => i.code + i.pointer), ['missing/a', 'missing/z']);
  assert.throws(() => add(add(plist())), ManualEdit);
});
test('explains broken property lists', () => {
  assert.throws(() => check(plist(), '<plist>\n<dict><key>a</key></dict></plist>', options('tr')), error => error instanceof CatalogError && error.line === 2);
  assert.throws(() => check(plist(), '<plist><dict>', options('tr')), CatalogError);
});
test('compares texts with substitutions in string catalogs', () => {
  const unit = value => ({ stringUnit:{ state:'translated', value } });
  const joined = (text, argNum, values) => ({ ...unit(text), substitutions:{ n:{ argNum, formatSpecifier:'lld', variations:{ plural:Object.fromEntries(Object.entries(values).map(([k, v]) => [k, unit(v)])) } } } });
  const file = tr => JSON.stringify({ sourceLanguage:'en', strings:{ '%@: %lld files':{ localizations:{ en:joined('%1$@: %#@n@', 2, { one:'%arg file', other:'%arg files' }), tr } } } }, null, 2);
  const run = tr => check(file(tr), file(tr), { format:'xcstrings', sourceLocale:'en', locale:'tr' }).issues.map(i => i.code + ' ' + i.path.slice(1).join('/'));
  assert.deepEqual(run(joined('%#@n@ (%1$@)', 2, { one:'%arg dosya', other:'%arg dosya' })), []);
  assert.deepEqual(run(unit('%1$@: %2$lld dosya')), []);
  assert.deepEqual(run(unit('%1$@: dosya')), ['placeholder ']);
  const wrong = joined('%1$@: %#@n@', 2, { one:'%arg dosya', other:'dosya' });
  assert.deepEqual(run(wrong), ['placeholder n/other']);
  const text = file(wrong);
  assert.equal(write(text, text, { format:'xcstrings', sourceLocale:'en', locale:'tr' }, ['%@: %lld files', 'n', 'other'], '%arg dosya').replace(/\s/g, ''),
    file(joined('%1$@: %#@n@', 2, { one:'%arg dosya', other:'%arg dosya' })).replace(/\s/g, ''));
});
test('adds a new text with substitutions to a string catalog', () => {
  const unit = value => ({ stringUnit:{ state:'translated', value } });
  const joined = (text, one, other) => ({ ...unit(text), substitutions:{ n:{ argNum:2, formatSpecifier:'lld', variations:{ plural:{ one:unit(one), other:unit(other) } } } } });
  const file = more => JSON.stringify({ sourceLanguage:'en', strings:{ k:{ localizations:{ en:joined('%1$@: %#@n@', '%arg file', '%arg files'), ...more } } }, version:'1.0' }, null, 2);
  const xcode = text => text.replace(/^(\s*"(?:[^"\\]|\\.)*"): /gm, '$1 : '), o = { format:'xcstrings', sourceLocale:'en', locale:'tr' };
  const value = { text:'%#@n@: %1$@', variables:{ n:{ one:'%arg dosya', other:'%arg dosya' } } }, wanted = file({ tr:joined(value.text, '%arg dosya', '%arg dosya') });
  for (const layout of [xcode, text => text]) assert.equal(write(layout(file()), layout(file()), o, ['k'], value), layout(wanted));
  assert.deepEqual(check(wanted, wanted, o).issues, []);
});

test('removes keys in every file type', () => {
  const cases = {
    js:['export default {\n  a: "x",\n}', "export default {\n  // first\n  a: 'y',\n  old: {\n    b: 'z',\n  },\n}\n", "export default {\n  // first\n  a: 'y',\n}\n"],
    php:["<?php return ['a' => 'x'];", "<?php return ['a' => 'y', 'old' => 'z'];", "<?php return ['a' => 'y'];"],
    yaml:['tr:\n  a: x\n'.replace('tr', 'en'), 'tr:\n  a: y\n  old: |\n    z\n    w\n', 'tr:\n  a: y\n'],
    xml:['<resources>\n<string name="a">x</string>\n</resources>', '<resources>\n    <string name="old">z</string>\n    <string name="a">y</string>\n</resources>\n', '<resources>\n    <string name="a">y</string>\n</resources>\n'],
    strings:['"a" = "x";\n', '"a" = "y";\n\n"old" = "z";\n\n"a2" = "w";\n', '"a" = "y";\n\n"a2" = "w";\n'],
    json:['{"a":"x"}', '{\n  "a": "y",\n  "old": "z"\n}\n', '{\n  "a": "y"\n}\n'],
  };
  for (const [format, [source, target, wanted]] of Object.entries(cases)) {
    for (const eol of ['\n', '\r\n']) assert.equal(write(source, target.replaceAll('\n', eol), { format, sourceLocale:'en', locale:'tr' }, ['old']), wanted.replaceAll('\n', eol), format);
  }
  // The first of two equal keys is the one that nothing uses.
  const twice = { format:'strings', sourceLocale:'en', locale:'tr' };
  assert.equal(write('"a" = "x";', '"a" = "1";\n"b" = "3";\n"a" = "2";\n', twice, ['a']), '"b" = "3";\n"a" = "2";\n');
});
test('--prune removes unknown keys and respects a baseline', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'dizelint-prune-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  mkdirSync(join(cwd, 'l'));
  const put = (name, text) => writeFileSync(join(cwd, name), text), get = name => readFileSync(join(cwd, name), 'utf8');
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/dizelint.js', import.meta.url)), ...args], { cwd, encoding:'utf8' });
  put('l/en.json', '{"a":"{n}"}'); put('l/tr.json', '{"a":"{m} x","old":"y"}');
  put('b.json', run('l', '--format', 'json').stdout);
  run('l', '--prune', '--code', 'none', '--baseline', 'b.json');
  assert.equal(get('l/tr.json'), '{"a":"{m} x","old":"y"}');
  const result = run('l', '--prune', '--code', 'none', '--fix');
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stderr, /removed 1 unknown keys from l\/tr\.json/);
  assert.equal(get('l/tr.json'), '{"a":"{n} x"}');
});
test('writes a ZIP file that other tools read', () => {
  const bytes = Buffer.concat(zip([['a/ş.json', Buffer.from('{}')], ['b.txt', Buffer.from('123456789')]], new Date(2026, 0, 2, 3, 4, 6)));
  assert.equal(bytes.readUInt32LE(0), 0x04034b50);
  // The well-known CRC-32 of "123456789".
  assert.ok(bytes.includes(Buffer.from('2639f4cb', 'hex')));
  const end = bytes.subarray(-22);
  assert.equal(end.readUInt16LE(10), 2);
  assert.equal(bytes.readUInt32LE(end.readUInt32LE(16)), 0x02014b50);
});
