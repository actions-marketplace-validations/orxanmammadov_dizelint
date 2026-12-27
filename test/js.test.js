import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, CatalogError, formatOf, localeOf } from '../lib/check.js';
import { discover } from '../lib/discover.js';
import { holdsObject, parseJs } from '../lib/js.js';

const plain = node => node.items ? node.type === 'array' ? [...node.items.values()].map(plain)
  : Object.fromEntries([...node.items].map(([k, v]) => [k, plain(v)])) : node.type === 'expression' ? undefined : node.value;
const read = text => plain(parseJs(text, (at, message) => { throw new Error(message); }));
const run = (a, b, options) => check('export default ' + a, 'export default ' + b, { format:'js', ...options }).issues;

test('finds the exported object', () => {
  for (const text of ['export default { a: "x" }', 'module.exports = { a: "x" };', '"use strict"\nexports.default = { a: "x" }',
    'import type { L } from "./l"\n\nconst tr: L = {\n  a: "x"\n}\n\nexport default tr\n', 'import X, { y } from "z"; export const tr: Record<string, { a: () => void }> = { a: "x" };',
    'const tr = { a: "x" }\nexport { tr as default }', 'const tr = { a: "x" }; export { tr }', 'export default defineMessages<{ a: string }>({ a: "x" })',
    'export default Object.freeze({ a: "x" } as const)', 'export default ({ a: "x" }) satisfies L\n', 'exports.tr = { a: "x" }',
    'function f(a) { return /[}"]/.test(a) ? `}${ `{` }` : a / 2 }\nexport default { a: "x" }']) assert.deepEqual(read(text), { a:'x' }, text);
  assert.deepEqual(read('export const a = { b: "x" }; export const c = { d: "y" }'), { a:{ b:'x' }, c:{ d:'y' } });
});
test('reads strings, keys and constants', () => {
  assert.deepEqual(read(String.raw`export default { 'a-b': 'it\'s\n', "c": "\u0131\x41\u{1F600}", 5: ` + '`x\n{y}`' + String.raw`, ['d']: 'long ' +
    'text' + 1, e: ['p', 'q'].x, f: [1, -2.5, true, null,], g: '' }`), { 'a-b':"it's\n", c:'ıA😀', 5:'x\n{y}', d:'long text1', e:undefined, f:[1, -2.5, true, null], g:'' });
  assert.deepEqual(read('const t = "{n} x"; const base = { a: "1", b: "2" }; export default { t, u: t, w: base.a, ...base, b: "3" }'), { t:'{n} x', u:'{n} x', w:'1', a:'1', b:'3' });
});
test('code only has to exist', () => {
  const code = 'export default { a: (n: number, m = {}): string => `${n}, ${m ? "}" : `,`}`, b(x) { return x > 1 ? "a, b" : "c" }, async c() {}, get d() { return 1 }, e: foo(1, 2), f, g: ({ a = 1 }) => a, h: function () {}, i: n ? "x" : "y", j: /[/,}]/g, l: new Map<string, () => void>(), m: (): Record<string, A<B, C>> => ({}), n: a<b, o: defineX(), k: "z" }';
  assert.deepEqual(read(code), { a:undefined, b:undefined, c:undefined, d:undefined, e:undefined, f:undefined, g:undefined, h:undefined, i:undefined, j:undefined, l:undefined, m:undefined, n:undefined, o:undefined, k:'z' });
  assert.deepEqual(run('{ a: n => `${n}`, b: "x" }', '{ a: "y", b: b => b }'), []);
  assert.deepEqual(run('{ a: n => n }', '{}').map(i => i.code), ['missing']);
});
test('a spread from another file may hold any key', () => {
  assert.deepEqual(run('{ a: "x", b: "{n}" }', '{ ...common, b: "{m}" }').map(i => i.code), ['placeholder']);
  assert.deepEqual(run('{ ...common, b: "x" }', '{ a: "y", b: "z" }'), []);
});
test('reports lines, repeated keys and syntax errors', () => {
  const issues = run('{ a: { b: "{n}" }, c: "x" }', '{\n  a: {\n    b: "{m}",\n  },\n  c: "y",\n  c: "z",\n}');
  assert.deepEqual(issues.map(i => [i.code, i.pointer, i.line, i.suggestion]), [['duplicate', '/c', 6, undefined], ['placeholder', '/a/b', 3, '{n}']]);
  for (const [text, line] of [['{\n a: "x"\n b: "y" }', 3], ['{\n a: "x', 2], ['{ a: "x"', 1], ['{\n a: }', 2], ['{\n a: `x', 2]])
    assert.throws(() => run('{}', text), e => e instanceof CatalogError && e.side === 'target' && e.line === line, text);
  const bomb = 'const a0 = ["x", "x"];' + Array.from({ length:40 }, (_, i) => 'const a' + (i + 1) + ' = [a' + i + ', a' + i + '];').join('') + 'export default { a40 }';
  assert.throws(() => check(bomb, bomb, { format:'js' }), CatalogError);
  assert.throws(() => run('{}', '['.repeat(200) + ']'.repeat(200)), CatalogError);
});
test('template text uses the same line ends as JavaScript', () => {
  assert.deepEqual(read('export default { a: `x\r\ny` }'), { a:'x\ny' });
});
test('files without data are not catalogs', () => {
  for (const text of ['', 'export default () => ({ a: 1 })', 'export default foo', 'console.log("x")', 'export * from "./tr"', 'const a = 1 / 2; if (a) { b() }', '}}} /'])
    assert.equal(holdsObject(text), false, text);
  assert.equal(holdsObject('export default { a: "x" b }'), true);
});
test('recognizes names such as trTR.ts', t => {
  assert.deepEqual([localeOf('l/trTR.ts'), localeOf('tr.mjs'), formatOf('a.cts'), formatOf('a.tsx')], ['tr-TR', 'tr', 'js', 'json']);
  const root = mkdtempSync(join(tmpdir(), 'dizelint-js-'));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  mkdirSync(join(root, 'l'));
  for (const name of ['enUS.ts', 'trTR.ts', 'en.d.ts', 'tr.d.ts']) writeFileSync(join(root, 'l', name), 'export default { a: "x" }');
  writeFileSync(join(root, 'l', 'deDE.ts'), 'export * from "x"');
  const found = discover(root, 'en', { shown:'' });
  assert.deepEqual(found.pairs.map(p => [p.source, p.target, p.locale]), [['l/enUS.ts', 'l/trTR.ts', 'tr-TR']]);
  assert.deepEqual(found.skipped, [{ file:'l/deDE.ts', reason:'no exported object to read' }]);
});
