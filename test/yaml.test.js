import test from 'node:test';
import assert from 'node:assert/strict';
import { check, CatalogError } from '../lib/check.js';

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
