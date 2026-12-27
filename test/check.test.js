import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check, CatalogError } from '../lib/check.js';
import { edit } from '../lib/edit.js';

const json = JSON.stringify;
const compare = (a, b, syntax) => check(json({ v: a }), json({ v: b }), { syntax }).issues;
const file = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('distinguishes dotted, nested, slash, and tilde keys', () => {
  const { issues } = check('{"a.b":"x","a":{"b":"x"},"~/":"x"}','{"a":{"b":"y"}}');
  assert.deepEqual(issues.map(i => i.pointer), ['/a.b', '/~0~1']);
});
test('reads CRLF line numbers, BOM and missing parent', () => {
  const { issues } = check('{\n "a": {\n "v":"abc"}}','\uFEFF{\r\n "a": {}}');
  assert.equal(issues[0].line, 2);
  assert.equal(issues[0].sourceLine, 3);
});
test('reports repeated keys, even if escaped, and checks the rest', () => {
  const { issues } = check('{"x":"{a}","y":"b"}', '{"x":"{a}",\n"\\u0078":"{b}"}');
  assert.deepEqual(issues.map(i => [i.code, i.severity, i.pointer, i.line, i.firstLine]),
    [['duplicate', 'error', '/x', 2, 1], ['placeholder', 'error', '/x', 2, undefined], ['missing', 'error', '/y', 1, undefined]]);
  // The same text twice is untidy, but nothing is lost.
  assert.equal(check('{"x":{"y":"a"}}', '{"x":{"y":"b"},"x":{"y":"b"}}').issues[0].severity, 'warning');
  const [own] = check('{"x":"a",\n"x":"b"}', '{"x":"c"}').issues;
  assert.deepEqual([own.side, own.sourceLine, own.firstLine], ['source', 2, 1]);
});
test('edits the used one of two equal keys and removes the unused one', () => {
  const text = '{\n  "x": "a",\n  "x": "b"\n}';
  assert.equal(edit(text, ['x'], 'c'), '{\n  "x": "a",\n  "x": "c"\n}');
  assert.deepEqual(JSON.parse(edit(text, ['x'], undefined)), { x: 'b' });
  assert.doesNotMatch(edit(text, ['x'], undefined), /"a"/);
});
test('rejects nonstandard JSON and non-object roots', () => {
  for (const bad of ['', '{"x":0,}', '{"x":1//x\n}', '[]', 'null', '{bad}']) {
    assert.throws(() => check(bad,'{}'), CatalogError);
  }
});
test('prototype names are data', () => {
  const raw = '{"__proto__":{"constructor":"{name}"},"hasOwnProperty":"a"}';
  assert.deepEqual(check(raw, raw).issues, []);
  assert.equal(check(raw, '{}').issues[0].pointer, '/__proto__/constructor');
});
test('array indexes are numeric paths', () => {
  assert.deepEqual(compare(['a','b'],['a'])[0].path, ['v', 1]);
});
test('type changes produce one actionable problem', () => {
  assert.deepEqual(compare({ a:'a', b:'b' }, null).map(i => i.code), ['type']);
  assert.equal(compare(['a'], { 0:'a' })[0].code, 'type');
});
test('reports blank translations only for nonblank originals', () => {
  assert.equal(compare('Hello','  \t')[0].code, 'blank');
  assert.deepEqual(compare('', ''), []);
});
test('double braces allow reordering and whitespace', () => {
  assert.deepEqual(compare('{{a}} {{b}}', '{{ b }} {{a}}'), []);
  assert.deepEqual(compare('{{a}} {{a}}', '{{a}}')[0].missing, ['{{a}}']);
});
test('Turkish percent position is literal', () => {
  assert.deepEqual(compare('{percent}%', '%{percent}'), []);
});
test('single renamed Unicode variable has a reviewable suggestion', () => {
  assert.equal(compare('Hi {{user.name}}','Selam {{ad.ı}}')[0].suggestion,'Selam {{user.name}}');
  assert.equal(compare('{a} {b}', '{x} {y}')[0].suggestion, undefined);
});
test('raw i18next interpolation differs from escaped interpolation', () => {
  assert.equal(compare('{{- email}}', '{{email}}')[0].code, 'placeholder');
});
test('printf positions, escaped percents and type order', () => {
  assert.deepEqual(compare('%s %d %%', '%2$d %1$s'), []);
  assert.equal(compare('%s %d', '%d %s')[0].code, 'placeholder');
});
test('allows local plural categories without losing nested arguments', () => {
  const msg = '{n, plural, one {{user} has one} other {{user} has #}}';
  assert.deepEqual(compare(msg, '{n, plural, other {{user} için #}}'), []);
  assert.deepEqual(compare(msg, '{n, plural, other {#}}')[0].missing, ['{user}']);
});
test('reports dropped ICU selects, exact cases and offsets', () => {
  assert.equal(compare('{on, select, true {Yes} other {No}}', 'Evet')[0].code, 'placeholder');
  assert.deepEqual(compare('{n, plural, offset:1 =0 {none} other {#}}', '{n, plural, other {#}}')[0].missing.length, 1);
  assert.deepEqual(compare('{n, plural, =1 {one} other {#}}', '{n, plural, other {#}}'), []);
  assert.deepEqual(compare('{n, plural, one {# day} other {# days}}', '{n} gün'), []);
  assert.deepEqual(compare('{n, plural, one {Day} other {Days}}', 'Gün'), []);
  assert.deepEqual(compare('{n, plural, one {a day} other {# days}}', 'gün')[0].missing, ['{n, cardinal}']);
});
test('flags bad ICU on the correct side', () => {
  const bad = '{n, plural, one {one}}';
  assert.equal(compare(bad,'x')[0].side,'source');
  assert.equal(compare('x',bad)[0].side,'target');
  assert.equal(compare('ok','{', 'icu')[0].code,'icu');
});
test('preserves numeric lexemes, BOM and spacing when replacing strings', () => {
  const text = '\uFEFF{"id":9007199254740993, "k":"aaa"}\r\n';
  assert.equal(edit(text, ['k'], 'bbb'), text.replace('aaa','bbb'));
});
test('can patch a new nested key and remove extras', () => {
  const text = edit('{"old": "test"}', ['a.b', 'k'], 'x');
  assert.deepEqual(JSON.parse(edit(text, ['old'], undefined)), { 'a.b': { k:'x' } });
});
test('prevents sparse array edits', () => {
  assert.throws(() => edit('{}', ['group',1], 'two'), /array-order/);
  assert.deepEqual(JSON.parse(edit('{"group":["one"]}', ['group',1], 'two')), { group:['one','two'] });
});
test('UI locales stay in sync', () => {
  assert.deepEqual(check(file('web/en.json'),file('web/tr.json')).issues, []);
});
test('demo covers both failing and passing catalogs', () => {
  assert.equal(check(file('examples/en.json'),file('examples/tr.json')).issues.length,5);
  assert.equal(check(file('examples/en.json'),file('examples/az.json')).issues.length,0);
});

test('python named slots must keep their names', () => {
  const [issue] = check('{"a":"Hello %(name)s"}', '{"a":"Salam %(ad)s"}').issues;
  assert.equal(issue.code, 'placeholder');
  assert.equal(issue.suggestion, 'Salam %(name)s');
});

test('formatted .NET slots are variables, their format may change', () => {
  const [issue] = check('{"a":"Total {0:N2}"}', '{"a":"Cəmi"}').issues;
  assert.deepEqual(issue.missing, ['{0:N2}']);
  assert.deepEqual(check('{"a":"Due {0:d}"}', '{"a":"Son tarix {0:D}"}').issues, []);
  assert.deepEqual(check('{"a":"Row {0}"}', '{"a":"Sətir {0:N0}"}').issues, []);
});

test('a percentage with a Turkish or Azerbaijani suffix is not a printf slot', () => {
  for (const target of ['Yarısı: %50si', '%20dən az', '%100den fazla']) {
    assert.deepEqual(check('{"a":"Half"}', JSON.stringify({ a: target })).issues, []);
  }
  assert.equal(check('{"a":"%ds left"}', '{"a":"qaldı"}').issues[0].code, 'placeholder');
  assert.equal(check('{"a":"Pad %5s"}', '{"a":"Boşluq"}').issues[0].code, 'placeholder');
});

test('Go indexes and Laravel plural conditions', () => {
  assert.deepEqual(compare('%d items by %s', '%[2]s tarihine dek %[1]d öğe'), []);
  assert.equal(compare('Empty: %v', 'Boş')[0].code, 'placeholder');
  assert.deepEqual(compare('{1}A week ago|:count weeks ago', ':count 周前'), []);
  assert.equal(compare('{0} item | {0} items', 'öğe')[0].code, 'placeholder');
});
test('ICU arguments already supplied by a plural', () => {
  assert.deepEqual(compare('{n, plural, one {Sent.} other {Sent.}}', '{n, plural, other {{n} gönderildi}}'), []);
  assert.deepEqual(compare('{n, plural, other {{n} files}}', '{n, plural, other {# dosya}}'), []);
  assert.deepEqual(compare('{n, plural, other {{user}}}', '{n, plural, other {#}}')[0].missing, ['{user}']);
});
test('the offline page shows the package version', () => {
  assert.ok(file('index.html').includes('DizeLint ' + JSON.parse(file('package.json')).version));
});
test('text between printf slots is not a variable in JSON', () => {
  assert.deepEqual(compare('%sin the browser%s', '%s브라우저에서%s'), []);
});
