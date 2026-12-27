import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, CatalogError, localeOf } from '../lib/check.js';
import { decode, encode } from '../lib/encoding.js';
import { discover } from '../lib/discover.js';
import { fixAll } from '../lib/fix.js';
import { languagesIn, pairCatalogs } from '../lib/pairs.js';
import { parseStrings } from '../lib/strings.js';
import { write } from '../lib/write.js';

const options = { format:'strings' };
const read = text => Object.fromEntries([...parseStrings(text, (at, message) => { throw new Error(at + ' ' + message); }).items].map(([key, node]) => [key, node.value]));
const codes = (a, b) => check('"k" = "' + a + '";', '"k" = "' + b + '";', options).issues.map(i => i.code);

test('reads keys, texts, comments and escapes', () => {
  assert.deepEqual(read('\uFEFF/* "no" = "x"; */\n"a" = "x"; // "no"\nCFBundleName="App" ;\n\'b\'\n=\n\'y\';;"same";"é\\"\\\\" = "1\\n2\\U0131\\u\n3";'),
    { a:'x', CFBundleName:'App', b:'y', same:'same', 'é"\\':'1\n2ıu\n3' });
  assert.deepEqual(read('// nothing\n'), {});
});
test('explains broken files', () => {
  for (const [text, line, why] of [['"a" = "x"\n"b" = "y";', 1, 'Expected ";" after "a"'], ['\n"a" = ;', 2, 'Expected a text for "a"'], ['\n\n"a" = "x', 3, 'Unclosed text'], ['/* x', 1, 'Unclosed comment'],
    ['= "x";', 1, 'Expected a key'], ['"a" = {};', 1, 'Unexpected "{"'], ['<?xml version="1.0"?>', 1, 'Expected "key" = "value"; found a property list']])
    assert.throws(() => check('', text, options), error => error instanceof CatalogError && error.line === line && error.detail === why, text);
});
test('compares variables the way Apple prints them', () => {
  assert.deepEqual(codes('%@ has %lld of %@', '%3$@ / %2$ld %1$@ %1$@'), []);
  assert.deepEqual(codes('%.1f MB, 100%%', '%f MB, %%100'), []);
  assert.deepEqual(codes('%@ of %d', '%d / %@'), ['placeholder']);
  assert.deepEqual(codes('%@', '%s'), ['placeholder']);
  assert.deepEqual(codes('50% off', '%50 indirim'), []);
  assert.deepEqual(codes('{name}', '{ad}'), ['placeholder']);
  const { text } = fixAll('"k" = "After %@";', '/* x */\n"k" = "Após %s"; // y\n', options, issues => issues);
  assert.equal(text, '/* x */\n"k" = "Após %@"; // y\n');
});
test('numbers variables that changed places', () => {
  const suggest = (a, b, format = 'strings') => (format === 'xml' ? check('<resources><string name="k">' + a + '</string></resources>', '<resources><string name="k">' + b + '</string></resources>', { format })
    : check('"k" = "' + a + '";', '"k" = "' + b + '";', options)).issues[0]?.suggestion;
  assert.equal(suggest('add %d media to %@.', '%@ x %d.'), '%2$@ x %1$d.');
  assert.equal(suggest('%s: %d', '%d (%s)', 'xml'), '%2$d (%1$s)');
  // Two equal types could mean either value.
  assert.equal(suggest('%@ %@ %d', '%d %@ %@'), undefined);
  assert.equal(suggest('%d %@', '%@ %1$d'), undefined);
});
test('finds language folders', () => {
  const paths = ['App/en.lproj/L.strings', 'App/tr.lproj/L.strings', 'App/zh-Hans.lproj/L.strings', 'App/en.lproj/M.strings', 'Mac/Base.lproj/L.strings', 'Mac/pt-BR.lproj/L.strings'];
  assert.deepEqual(pairCatalogs(paths).pairs.map(p => [p.source, p.target, p.locale, !!p.absent]), [
    ['App/en.lproj/L.strings', 'App/tr.lproj/L.strings', 'tr', false], ['App/en.lproj/L.strings', 'App/zh-Hans.lproj/L.strings', 'zh-Hans', false],
    ['App/en.lproj/M.strings', 'App/tr.lproj/M.strings', 'tr', true], ['App/en.lproj/M.strings', 'App/zh-Hans.lproj/M.strings', 'zh-Hans', true],
    ['Mac/Base.lproj/L.strings', 'Mac/pt-BR.lproj/L.strings', 'pt-BR', false]]);
  assert.deepEqual(languagesIn(['Base.lproj/L.strings', 'tr.lproj/L.strings']), ['en', 'tr']);
  assert.equal(localeOf('App/pt-BR.lproj/L.strings'), 'pt-BR');
});
test('adds a text without separating a comment from its key', () => {
  const source = '"a" = "A";\n"b" = "B";\n"c" = "C";\n"d" = "D";';
  const target = '/* first */\n"a" = "1";\n\n/* third */\n"c" = "3";\n';
  const more = write(source, target, options, ['b'], 'iki "2"');
  assert.equal(more, '/* first */\n"a" = "1";\n\n"b" = "iki \\"2\\"";\n\n/* third */\n"c" = "3";\n');
  assert.equal(write(source, target, options, ['d'], '4'), target + '"d" = "4";\n');
  assert.equal(write(source, '', options, ['a'], '1'), '"a" = "1";\n');
  assert.equal(write(source, target, options, ['a'], 'x'), target.replace('"1"', '"x"'));
});
test('keeps the encoding of a file', () => {
  for (const encoding of ['utf-8', 'utf-16le', 'utf-16be']) for (const mark of ['', '\uFEFF']) {
    const text = mark + '"a" = "ığ 😀";\n';
    assert.deepEqual(decode(encode(text, encoding), 'strings'), { text, encoding });
  }
  assert.throws(() => decode(encode('{"a":"x"}', 'utf-16le').with?.(0, 255) ?? Uint8Array.of(255, 0), 'json'), TypeError);
  const root = mkdtempSync(join(tmpdir(), 'dizelint-'));
  try {
    for (const [name, text] of [['en', '"a" = "%@";'], ['tr', '\uFEFF"a" = "%s ığ";'], ['az', '<?xml version="1.0"?><plist/>']]) {
      mkdirSync(join(root, name + '.lproj'));
      writeFileSync(join(root, name + '.lproj/L.strings'), encode(text, name === 'tr' ? 'utf-16le' : 'utf-8'));
    }
    assert.deepEqual(discover(root).skipped.map(item => item.reason), ['a property list']);
    execFileSync(process.execPath, [new URL('../bin/dizelint.js', import.meta.url).pathname.replace(/^\/(?=\w:)/, ''), root, '--fix'], { stdio:'pipe' });
    assert.deepEqual(decode(readFileSync(join(root, 'tr.lproj/L.strings')), 'strings'), { text:'\uFEFF"a" = "%@ ığ";', encoding:'utf-16le' });
  } finally { rmSync(root, { recursive:true }); }
});
