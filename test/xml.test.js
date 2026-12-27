import test from 'node:test';
import assert from 'node:assert/strict';
import { check, CatalogError, localeOf } from '../lib/check.js';
import { androidLocale, languagesIn, pairCatalogs } from '../lib/pairs.js';
import { fixAll } from '../lib/fix.js';
import { ManualEdit, write } from '../lib/write.js';
import { parseXml } from '../lib/xml.js';

const wrap = body => '<?xml version="1.0" encoding="utf-8"?>\n<resources xmlns:xliff="urn:x">\n' + body + '\n</resources>\n';
const plain = node => node.items ? Object.fromEntries([...node.items].map(([k, v]) => [k, plain(v)])) : node.type === 'expression' ? undefined : node.value;
const read = body => plain(parseXml(wrap(body), (at, message) => { throw new Error(message); }));
const run = (a, b, options) => check(wrap(a), wrap(b), { format:'xml', ...options }).issues;
const text = (value, name = 'a') => '<string name="' + name + '">' + value + '</string>';

test('reads texts, plurals and arrays', () => {
  assert.deepEqual(read('<!-- <string name="no">x</string> -->' + text('x') + '<color name="c">#fff</color><style name="s"><item name="i">y</item></style>' +
    '<plurals name="p"><item quantity="one">%d x</item>\n<item quantity="other"/></plurals><string-array name="l"><item>1</item><item>2</item></string-array><item type="string" name="t">z</item>'),
  { a:'x', p:{ one:'%d x', other:'' }, l:{ 0:'1', 1:'2' }, t:'z' });
  assert.deepEqual(read('<string name="a" translatable="false">x</string><string name="b" product="tablet">x</string>' + text('y', 'b') + '&gt;' + text('@string/b', 'c')), { 'b (tablet)':'x', b:'y', c:undefined });
});
test('reads Android escapes, spaces and markup', () => {
  for (const [raw, value] of [['It\\\'s \\"x\\" \\u0131\\n\\@', 'It\'s "x" ı\n@'], ['\n   a\n   b  ', 'a b'], ['"  a  b "', '  a  b '], ['a &amp; b &#x131; &lt;b&gt;', 'a & b ı <b>'],
    ['<b>%1$s</b> <xliff:g id="n" example="5">%2$d</xliff:g>', '<b>%1$s</b> %2$d'], ['<![CDATA[<i>x</i> & y]]>', '<i>x</i> & y'], ['<a href="x">y</a>', '<a href="x">y</a>'], ['a\\u0020', 'a ']])
    assert.equal(read(text(raw)).a, value, raw);
});
test('compares variables the way Java prints them', () => {
  assert.deepEqual(run(text('%1$s of %2$s'), text('%2$s / %1$s (%1$s)')), []);
  assert.deepEqual(run(text('%s ms'), text('% ms')).map(i => i.missing), [['%s']]);
  assert.deepEqual(run(text('%,d x'), text('%d y')).map(i => i.code), ['placeholder']);
  const plural = (one, other) => '<plurals name="p"><item quantity="one">' + one + '</item><item quantity="other">' + other + '</item></plurals>';
  assert.deepEqual(run(plural('%d file', '%d files'), plural('bir dosya', '%d dosya'), { locale:'tr' }), []);
  assert.deepEqual(run(plural('%s file', '%s files'), plural('bir dosya', '%s dosya'), { locale:'tr' }), []);
  // "one" is also 21 in Russian.
  assert.deepEqual(run(plural('%d file', '%d files'), plural('файл', '%d файлов'), { locale:'ru' }).map(i => i.pointer), ['/p/one', '/p/few', '/p/many']);
  assert.deepEqual(run(plural('%1$d in %2$s', '%1$d in %2$s'), plural('bir', '%1$d, %2$s'), { locale:'tr' })[0].missing, ['%2$s']);
});
test('broken files fail with a line number', () => {
  for (const [body, line] of [[text('x') + '\n<string name="b">x', 4], ['<string name="a"><b>x</string>', 3], [text('x') + '\n<b>', 4], ['<string>x</string>', 3], ['<plurals name="p"><item>x</item></plurals>', 3], ['\n<string name=a>x</string>', 4]])
    assert.throws(() => run('', body), e => e instanceof CatalogError && e.side === 'target' && e.line === line, body);
  assert.throws(() => check('<resources/>', '<html/>', { format:'xml' }), CatalogError);
  assert.deepEqual(run(text('x'), text('y') + '\n' + text('z')).map(i => [i.code, i.line]), [['duplicate', 4]]);
});
test('pairs the folders of a project', () => {
  const files = ['app/res/values/strings.xml', 'app/res/values-tr/strings.xml', 'app/res/values-pt-rBR/strings.xml', 'app/res/values-b+sr+Latn/strings.xml', 'app/res/values-night/strings.xml',
    'app/res/values-v21/strings.xml', 'app/res/values-car/strings.xml', 'lib/res/values-tr/strings.xml', 'app/build/res/values/strings.xml', 'app/build/res/values-tr/strings.xml', 'en/pom.xml', 'tr/pom.xml'];
  assert.deepEqual(pairCatalogs(files).pairs.map(p => [p.source, p.target, p.locale, p.sourceLocale]), [['sr-Latn', 'b+sr+Latn'], ['pt-BR', 'pt-rBR'], ['tr', 'tr']]
    .map(([locale, folder]) => ['app/res/values/strings.xml', 'app/res/values-' + folder + '/strings.xml', locale, 'en']));
  assert.deepEqual([androidLocale('values-in/a.xml'), localeOf('C:\\x\\values-iw\\strings.xml'), localeOf('values/strings.xml')], ['in', 'iw', undefined]);
  assert.deepEqual(languagesIn(files), ['en']);
});
test('edits and corrections keep the file', () => {
  const edit = (a, b, path, value) => write(wrap(a), wrap(b), { format:'xml' }, path, value);
  assert.equal(edit(text('x'), '    ' + text('y') + ' <!-- n -->', ['a'], 'O\'nun <b>"adı"</b> & x\n'), wrap('    ' + text('O\\\'nun <b>\\"adı\\"</b> &amp; x\\n') + ' <!-- n -->'));
  assert.equal(edit(text('x'), text('&lt;i>'), ['a'], '<b>'), wrap(text('&lt;b>')));
  assert.equal(edit(text('x') + text('x', 'b'), text('y'), ['b'], '1 < 2'), wrap(text('y') + '\n' + text('1 &lt; 2', 'b')));
  assert.equal(edit(text('x'), text('<![CDATA[<i>]]>'), ['a'], '<b> & y'), wrap(text('<![CDATA[<b> & y]]>')));
  assert.equal(edit(text('x') + text('x', 'b') + text('x', 'c'), '    ' + text('y') + '\n    ' + text('y', 'c'), ['b'], ' z  '), wrap('    ' + text('y') + '\n    ' + text('\\u0020z \\u0020', 'b') + '\n    ' + text('y', 'c')));
  const plural = '<plurals name="p"><item quantity="one">x</item><item quantity="other">y</item></plurals>';
  assert.equal(edit(text('x') + plural, '    ' + text('y'), ['p', 'other'], 'z'), wrap('    ' + text('y') + '\n    <plurals name="p">\n        <item quantity="other">z</item>\n    </plurals>'));
  assert.equal(edit(plural, plural.replaceAll('<item', '\n    <item'), ['p', 'many'], 'z'), wrap(plural.replaceAll('<item', '\n    <item').replace('\n    <item quantity="other"', '\n    <item quantity="many">z</item>$&')));
  assert.throws(() => edit(text('x'), text('<xliff:g id="n">%s</xliff:g>'), ['a'], 'z'), ManualEdit);
  assert.deepEqual(fixAll(wrap(text('%1$s: %2$d')), wrap(text('%1$s: %2$s')), { format:'xml' }), { text:wrap(text('%1$s: %2$d')), count:1 });
});
test('variables that differ only in case are corrected together', () => {
  const [issue] = check('{"a":"{filterType} {filterValue}"}', '{"a":"{filtervalue}: {filter_type}"}').issues;
  assert.equal(issue.suggestion, '{filterValue}: {filterType}');
  assert.equal(check('{"a":"{a} {b}"}', '{"a":"{x} {y}"}').issues[0].suggestion, undefined);
  assert.equal(fixAll('export default { a: "{aB} {c}" }', "export default { a: '{C} {ab}' }", { format:'js' }).text, "export default { a: '{c} {aB}' }");
});
