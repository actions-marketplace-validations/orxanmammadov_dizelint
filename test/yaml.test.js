import test from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { parseWhole, parseYaml } from '../lib/yaml.js';
import { check, readPair, CatalogError } from '../lib/check.js';

const run = (a, b, options) => check(a, b, { format: 'yaml', ...options }).issues;
const codes = (...args) => run(...args).map(i => i.code + ' ' + i.pointer);
const rails = { sourceLocale: 'en', locale: 'tr' };

test('a Rails language at the top is not a key', () => {
  const [issue] = run('en:\n  a: "Hi %{name}"\n', '# x\ntr:\n  b: x\n  a: "Selam %{ad}"\n', rails);
  assert.deepEqual([issue.pointer, issue.line, issue.sourceLine], ['/a', 4, 2]);
  assert.throws(() => run('en:\n  a: x\n', 'en:\n  a: y\n', rails), e => e instanceof CatalogError && /found "en"/.test(e.detail));
  assert.deepEqual(codes('en:\n  a: x\n', '', rails), ['missing /a']);
  assert.deepEqual(codes('home:\n  a: x\n', 'home:\n  a: y\n', rails), []);
});
test('scalars are text and empty values are blank', () => {
  assert.deepEqual(codes('a: yes\nb: 1.50\nc: x\nno: n\n', "a: 'yes'\nb: bir\nc:\nno: h\n"), ['blank /c']);
  assert.deepEqual(codes('a: |\n  one\n  {x}\nl: [p, q]\n', 'a: >-\n  bir\n  {x}\nl: [p]\n'), ['missing /l/1']);
});
test('aliases and merge keys', () => {
  assert.deepEqual(codes('b: &b {x: "{n}", y: z}\nc:\n  <<: *b\n  y: w\nd: *b\n', 'b: {x: "{n}", y: z}\nc: {x: "{m}", y: w}\nd: {x: "{n}", y: z}\n'), ['placeholder /c/x']);
  const bomb = 'a0: &a0 [x, x]\n' + Array.from({ length: 40 }, (_, i) => 'a' + (i + 1) + ': &a' + (i + 1) + ' [*a' + i + ', *a' + i + ']\n').join('');
  assert.throws(() => run(bomb, 'a: b\n'), CatalogError);
  assert.throws(() => run('a: &a\n  b: *a\n', 'a: b\n'), CatalogError);
});
test('invalid YAML fails with a line number', () => {
  for (const [text, line] of [['a: "x\n', null], ['a: x\n---\nb: y\n', null], ['- a\n', 1], ['a: *none\n', 1]]) {
    assert.throws(() => run('a: x\n', text), e => e instanceof CatalogError && e.side === 'target' && (line === null || e.line === line), text);
  }
});
test('a repeated YAML key is reported and the last text is checked', () => {
  const issues = run('a: "{n}"\n', 'a: "{n}"\na: "{m}"\n');
  assert.deepEqual(issues.map(i => [i.code, i.line, i.firstLine]), [['duplicate', 2, 1], ['placeholder', 2, undefined]]);
});
test('one text may replace nested plural forms and the reverse', () => {
  const forms = 'a:\n  one: "one day"\n  other: "%{count} days"\n';
  assert.deepEqual(codes(forms, 'a: "%{count} gün"\n', rails), []);
  assert.deepEqual(codes(forms, 'a: "gün"\n', rails), ['placeholder /a']);
  assert.deepEqual(codes('a: "%{count} days"\n', 'a:\n  one: bir gün\n  other: "gün"\n', rails), ['placeholder /a/other']);
  assert.equal(check(forms, 'a: "%{count} gün"\n', { format: 'yaml', ...rails }).checked, 2);
  assert.deepEqual(codes('a: {b: x}\n', 'a: x\n'), ['type /a']);
});
test('Symfony variables and choices', () => {
  assert.deepEqual(run('a: Hi %name%\n', 'a: Selam %ad%\n')[0].missing, ['%name%']);
  assert.deepEqual(codes('a: "{0} None|{1} One|]1,Inf[ %count% items"\n', 'a: "Öğe yok|%count% öğe"\n'), []);
  assert.deepEqual(codes('a: "One|{{ limit }} or {{ limit }}"\n', 'a: "{{ limit }}"\n'), []);
  assert.deepEqual(codes('a: "One|%count% items"\n', 'a: "Bir|öğe"\n'), ['placeholder /a']);
});
test('date formats may change, numbers may not', () => {
  assert.deepEqual(codes('a: "%Y-%m-%d"\nb: "%d %b"\n', 'a: "%-d.%m.%Y"\nb: "%B %e %Hh%M"\n'), []);
  assert.deepEqual(codes('a: between 0% and 100%\n', 'a: 0%至100%\n'), []);
  assert.deepEqual(codes('a: "%d%% of %s"\n', 'a: "%% %s"\n'), ['placeholder /a']);
});
test('reads quoted texts as Ruby does', () => {
  const source = 'en:\n  a: "One %{x}\n  two\n\n  three"\n  b: B\n', options = { format: 'yaml', locale: 'tr', sourceLocale: 'en' };
  const codes = target => check(source, target, options).issues.map(({ code, line }) => [code, line]);
  assert.deepEqual(codes('tr:\n  a: "Bir %{x} iki"\n  b: C\n'), []);
  assert.deepEqual(codes("tr:\n  a: 'Bir\n  iki'\n  b: C\n"), [['placeholder', 2]]);
  assert.equal(readPair(source, source, { ...options, locale: 'en' })[1].items.get('a').value, 'One %{x} two\nthree');
  assert.throws(() => check(source, 'tr:\n  a: "Bir\n  b: C\n', options), CatalogError);
});
test('the quick reader gives the same as the library', () => {
  const texts = ['a: b\n', '# c\n---\na: b # not a text\n', 'a:\n  b: "x \\"y\\" \\u00e9\\n"\n  c: \'it\'\'s\'\n', 'a: |\n  one\n   two\n\nb: >-\n  x\n  y\n', 'a:\n- x\n- y: z\nb: c\n', 'a: one\n  two\nb:\nc: ~\nd: null\n',
    'a: 1\nb: 1.0\nc: yes\nd: 0x10\n1: e\n', '"a b": c\n\'d\': e\n"f\\n": g\n', 'a:\r\n  b: c\r\n\r\n  d: "e"\r\n', 'a: b\na: c\nd: { e: f, g: [h] }\n', 'a: &x\n  b: c\nd: *x\n', 'a: &x { b: c }\nd:\n  <<: *x\n  e: f\n', 'a: b: c\n', 'a:\n    b: c\n  d: e\n', 'a: b\n...\n',
    'a: !str 5\nb: "one\n  two"\nc: d\n', 'a: x:y\nb: x#y\nc: http://a.b/c\n', '{}\n', '# only\n', '', 'a: "b" c\n', 'a: b\n---\na: c\n', '\ta: b\n', 'a: "b"   \n b: c\n', 'a: "one\nb: two"\nc: d\n', 'a: "x"\n  y\n', 'a: [b,\n  c]\nd: e', '- a\n- b\n', 'a: -5\nb: - c\nd: %{x} y\n', "a: 'b\\'\nc: d\n", 'a : b\n', 'a:b\n'];
  const run = (read, text) => { try { return read(text, (at, message) => { throw new Error(at + message); }); } catch (error) { return error.message; } };
  for (const text of texts) assert.ok(isDeepStrictEqual(run(parseYaml, text), run(parseWhole, text)), JSON.stringify(text));
});
