import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, CatalogError } from '../lib/check.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const codes = (a, b, options) => check(JSON.stringify(a), JSON.stringify(b), { format:'arb', ...options }).issues.map(i => i.code + ' ' + i.pointer);
const plural = (a, b) => codes({ a }, { a:b });

test('descriptions are not messages', () => {
  const source = { '@@locale':'en', a:'Hi {name}', '@a':{ description:'x', placeholders:{ name:{ type:'String' } } } };
  assert.deepEqual(codes(source, { '@@locale':'tr', a:'Selam {name}' }, { sourceLocale:'en', locale:'tr' }), []);
  assert.equal(check(JSON.stringify(source), '{}', { format:'arb' }).checked, 1);
  assert.deepEqual(codes(source, { a:'Selam {ad}', '@b':{} }), ['placeholder /a']);
  assert.deepEqual(codes({ a:'x' }, { a:'y', b:'z' }), ['extra /b']);
});
test('@@locale has to agree with the file name', () => {
  const run = (own, locale) => codes({ a:'x' }, { '@@locale':own, a:'y' }, { sourceLocale:'en', locale });
  assert.throws(() => run('en', 'tr'), e => e instanceof CatalogError && e.side === 'target' && /"tr", found "en"/.test(e.detail));
  for (const [own, locale] of [['pt_BR', 'pt-BR'], ['en_Shaw', 'en-Shaw'], ['cz', 'cs'], ['en', undefined]]) assert.deepEqual(run(own, locale), []);
});
test('a language uses only the plural forms that it needs', () => {
  assert.deepEqual(plural('{n, plural, =0 {None} =1 {One} other {{n} items}}', '{n, plural, other {{n} öğe}}'), []);
  assert.deepEqual(plural('{n, plural, one {# item} other {# items}} of {m}', '{n} / {m}'), []);
  assert.deepEqual(plural('{n} of {m} typing', '{n, plural, one {# печатает} few {# печатают} other {# печатают}} {m}'), []);
  assert.deepEqual(plural('{n, plural, one {# item} other {# items}}', 'öğe'), ['placeholder /a']);
  assert.deepEqual(plural('{who} sent {n}', '{who} {x, plural, other {#}} {n}'), ['placeholder /a']);
});
test('cli, --fix and action read ARB folders', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'dizelint-arb-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  mkdirSync(join(cwd, 'l10n'));
  const save = (name, value) => writeFileSync(join(cwd, 'l10n', name), JSON.stringify(value, null, 2));
  save('app_en.arb', { '@@locale':'en', a:'Hi {name}', '@a':{ description:'{x}' }, c:'{n, plural, one {bad day} other {bad days}}' });
  save('app_tr.arb', { '@@locale':'tr', a:'Selam {ad}', '@a':{ description:'{y}' }, c:'{n, plural, one {bad day} other {gün}}' });
  const run = (file, args) => spawnSync(process.execPath, [join(root, file), ...args], { cwd, encoding:'utf8', env:{ ...process.env, GITHUB_STEP_SUMMARY:'' } });
  const action = run('review.cjs', ['l10n']);
  assert.equal(action.status, 1);
  assert.match(action.stdout, /expected \{name\}, unexpected \{ad\}/);
  assert.match(action.stdout, /2 findings/);
  const fixed = run('bin/dizelint.js', ['l10n', '--fix']);
  assert.equal(fixed.status, 0);
  assert.equal(JSON.parse(readFileSync(join(cwd, 'l10n/app_tr.arb'), 'utf8')).a, 'Selam {name}');
  assert.match(readFileSync(join(cwd, 'l10n/app_tr.arb'), 'utf8'), /\{y\}/);
});
