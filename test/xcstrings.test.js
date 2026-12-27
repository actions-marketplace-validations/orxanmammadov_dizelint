import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, CatalogError } from '../lib/check.js';
import { fixAll } from '../lib/fix.js';
import { ManualEdit, write } from '../lib/write.js';
import { catalogPairs } from '../lib/xcstrings.js';

const unit = (value, state = 'translated') => ({ stringUnit:{ state, value } });
const plural = forms => ({ variations:{ plural:Object.fromEntries(Object.entries(forms).map(([k, v]) => [k, unit(v)])) } });
// The layout of Xcode.
const file = strings => JSON.stringify({ sourceLanguage:'en', strings, version:'1.0' }, null, 2).replace(/^(\s*"(?:[^"\\]|\\.)*"): /gm, '$1 : ').replace(/^(.*)\{\}/gm, (line, start) => start + '{\n\n' + /^ */.exec(line)[0] + '}');
const options = locale => ({ format:'xcstrings', sourceLocale:'en', locale });
const run = (text, locale = 'tr') => check(text, text, options(locale));
const found = (text, locale) => run(text, locale).issues.map(i => i.code + ' ' + i.pointer);

test('compares every language with the source in the same file', () => {
  const text = file({ '%@ files':{ localizations:{ tr:unit('%d dosya'), 'pt-BR':unit('%@ arquivos') } }, title:{ localizations:{ en:unit('Hello %@'), tr:unit('Merhaba') } },
    Save:{}, 'Not yet':{ localizations:{ tr:unit('', 'new') } }, Old:{ extractionState:'stale' }, Brand:{ shouldTranslate:false }, EMPTY:{ localizations:{ en:unit('x'), tr:unit(' ') } } });
  assert.deepEqual(catalogPairs('a/L.xcstrings', text).map(p => [p.source, p.target, p.locale, p.sourceLocale]), ['pt-BR', 'tr'].map(l => ['a/L.xcstrings', 'a/L.xcstrings', l, 'en']));
  assert.deepEqual(found(text), ['placeholder /%@ files', 'placeholder /title', 'missing /Save', 'missing /Not yet', 'blank /EMPTY']);
  assert.equal(run(text).issues.find(i => i.code === 'missing').line, text.split('\n').findIndex(line => line.includes('"Save"')) + 1);
  assert.equal(run(text, 'pt-BR').issues.filter(i => i.code === 'placeholder').length, 0);
});
test('a key that is only a name does not show its variables', () => {
  assert.deepEqual(found(file({ VALUE_AND_UNIT:{ localizations:{ tr:unit('%1$@ %2$@') } } })), []);
});
test('understands plural and device forms', () => {
  const items = tr => file({ '%lld items':{ localizations:{ en:plural({ one:'%lld item', other:'%lld items' }), tr } } });
  assert.deepEqual(found(items(plural({ one:'Bir öğe', other:'%lld öğe' }))), []);
  assert.deepEqual(found(items(unit('%lld öğe'))), []);
  assert.deepEqual(found(items(plural({ one:'%lld öğe', other:'öğe' }))), ['placeholder /%lld items/other']);
  assert.deepEqual(found(file({ '%lld items':{ localizations:{ tr:plural({ other:'%@ öğe' }) } } })), ['placeholder /%lld items/other']);
  assert.deepEqual(found(file({ 'Tap here':{ localizations:{ tr:{ variations:{ device:{ mac:unit('Tıkla'), iphone:unit('') } } } } } })), ['blank /Tap here/iphone']);
  assert.deepEqual(found(file({ '%lld of %@':{ localizations:{ tr:{ ...unit('%#@n@'), substitutions:{} } } } })), []);
});
test('changes one entry and keeps the layout of Xcode', () => {
  const strings = { 10:{}, 2:{ localizations:{ de:unit('zwei'), zh:unit('二') } }, '%lld items':{ comment:'c', localizations:{ en:plural({ one:'%lld item', other:'%lld items' }) } } };
  for (const eol of ['\n', '\r\n']) {
    const text = file(strings).replaceAll('\n', eol);
    assert.equal(write(text, text, options('tr'), ['2'], 'iki'), file({ ...strings, 2:{ localizations:{ de:unit('zwei'), tr:unit('iki'), zh:unit('二') } } }).replaceAll('\n', eol));
    assert.equal(write(text, text, options('tr'), ['10'], 'on'), file({ ...strings, 10:{ localizations:{ tr:unit('on') } } }).replaceAll('\n', eol));
    assert.equal(write(text, text, options('tr'), ['%lld items', 'other'], '%lld öğe'), file({ ...strings, '%lld items':{ comment:'c', localizations:{ en:plural({ one:'%lld item', other:'%lld items' }), tr:plural({ other:'%lld öğe' }) } } }).replaceAll('\n', eol));
  }
  const compact = JSON.stringify({ sourceLanguage:'en', strings:{ a:{ localizations:{ tr:unit('x', 'needs_review') } } } });
  assert.equal(write(compact, compact, options('tr'), ['a'], 'y'), compact.replace('"x"', '"y"').replace('needs_review', 'translated'));
  const joined = file({ a:{ localizations:{ tr:{ ...unit('%#@n@'), substitutions:{} } } } });
  assert.throws(() => write(joined, joined, options('tr'), ['a'], 'y'), ManualEdit);
  const wrong = file({ 'After %@':{ localizations:{ tr:unit('%s sonra') } } });
  assert.deepEqual(fixAll(wrong, wrong, options('tr')), { text:wrong.replace('%s', '%@'), count:1 });
});
test('explains files that are no string catalog', () => {
  assert.throws(() => check('{}', '{}', options('tr')), error => error instanceof CatalogError && /string catalog/.test(error.detail));
  assert.throws(() => run('{\n"sourceLanguage":}'), error => error instanceof CatalogError && error.line === 2);
});

const root = fileURLToPath(new URL('..', import.meta.url));
function project(t, files) {
  const cwd = mkdtempSync(join(tmpdir(), 'dizelint-xc-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  for (const [name, text] of Object.entries(files)) { mkdirSync(join(cwd, name, '..'), { recursive:true }); writeFileSync(join(cwd, name), text); }
  return { read:name => readFileSync(join(cwd, name), 'utf8'), write:(name, text) => writeFileSync(join(cwd, name), text),
    run:(tool, args = [], env = {}) => spawnSync(process.execPath, [join(root, tool), ...args], { cwd, encoding:'utf8', env:{ ...process.env, GITHUB_STEP_SUMMARY:'', ...env } }) };
}
test('--fix corrects all languages of one file, and a baseline keeps them apart', t => {
  const text = file({ 'After %@':{ localizations:{ az:unit('%s sonra'), tr:unit('%d sonra') } }, 'By %@':{ localizations:{ az:unit('x'), tr:unit('%@') } } });
  const p = project(t, { 'App/L.xcstrings':text });
  const report = p.run('bin/dizelint.js', ['App/L.xcstrings', '--format', 'json']);
  assert.deepEqual(JSON.parse(report.stdout).map(r => [r.locale, r.issues.length]), [['az', 2], ['tr', 1]]);
  p.write('b.json', JSON.stringify(JSON.parse(report.stdout).filter(r => r.locale === 'az')));
  assert.match(p.run('bin/dizelint.js', ['App/L.xcstrings', '--baseline', 'b.json']).stdout, /\(az\) · 2 checked · 0 findings\n.*\(tr\) · 2 checked · 1 findings/);
  assert.equal(p.run('bin/dizelint.js', ['App', '--fix']).status, 1);
  assert.equal(p.read('App/L.xcstrings'), text.replace('%s', '%@').replace('%d', '%@'));
});
test('the action reads the settings file, and its inputs win', t => {
  const p = project(t, { 'l/en.json':'{"a":"{n}","b":"x"}', 'l/tr.json':'{"a":"{m}","b":""}', 'dizelint.config.json':'{"folders":["l"],"only":["blank"]}' });
  const run = (env = {}) => p.run('review.cjs', [], { GITHUB_WORKSPACE:'', ...env });
  assert.match(run().stdout, /1 findings\n::error file=l\/tr\.json,line=1,title=DizeLint::\/b — blank/);
  p.write('dizelint.config.json', '{"folders":["l"],"ignore":["tr.json"]}');
  assert.equal(run().status, 2);
  p.write('dizelint.config.json', '{"folders":["nowhere"]}');
  assert.match(run({ INPUT_DIRECTORY:'l' }).stdout, /2 findings/);
  p.write('dizelint.config.json', '{"only":["blnk"]}');
  assert.match(run({ INPUT_DIRECTORY:'l' }).stderr, /unknown rule "blnk"/);
  p.write('dizelint.config.json', '{"folders":["l"]}');
  p.write('old.json', p.run('bin/dizelint.js', ['l', '--format', 'json']).stdout);
  assert.equal(run().status, 1);
  p.write('dizelint.config.json', '{"folders":["l"],"baseline":"old.json"}');
  assert.equal(run().status, 0);
});
