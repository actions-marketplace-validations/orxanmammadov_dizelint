import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../lib/check.js';
import { languagesIn, pairCatalogs, progress } from '../lib/pairs.js';

const pairs = (files, language) => pairCatalogs(files, language).pairs.map(p => p.source + ' ' + p.target + (p.absent ? ' absent' : ''));

test('one file per language', () => {
  assert.deepEqual(pairs(['l/en.json', 'l/tr.json', 'l/pt_BR.json', 'l/index.json', 'l/package.json', 'other/az.json']),
    ['l/en.json l/pt_BR.json', 'l/en.json l/tr.json']);
  assert.deepEqual(pairs(['app_en.json', 'app_tr.json', 'other_az.json']), ['app_en.json app_tr.json']);
});
test('one folder per language, at any depth', () => {
  assert.deepEqual(pairs(['en/a.json', 'en/x/b.json', 'tr/a.json', 'tr/x/b.json']), ['en/a.json tr/a.json', 'en/x/b.json tr/x/b.json']);
  assert.deepEqual(pairs(['i/en/app.en.json', 'i/tr/app.tr.json', 'i/tr/app.az.json']), ['i/en/app.en.json i/tr/app.tr.json']);
});
test('language inside the file name', () => {
  assert.deepEqual(pairs(['en.docs.json', 'zh_hans.docs.json', 'm.en.json', 'm.tr.json']), ['en.docs.json zh_hans.docs.json', 'm.en.json m.tr.json']);
});
test('a constant language folder above the catalogs', () => {
  assert.deepEqual(pairs(['docs/en/i18n/en.json', 'docs/en/i18n/tr.json']), ['docs/en/i18n/en.json docs/en/i18n/tr.json']);
});
test('regional English is a source only without a plain one', () => {
  assert.deepEqual(pairs(['en-GB.json', 'en-US.json', 'tr.json']), ['en-US.json en-GB.json', 'en-US.json tr.json']);
  assert.deepEqual(pairs(['en_US.json', 'en.json', 'tr.json']), ['en.json en_US.json', 'en.json tr.json']);
  assert.deepEqual(pairs(['en-GB.json', 'tr.json']), ['en-GB.json tr.json']);
});
test('another source language', () => {
  assert.deepEqual(pairs(['en.json', 'tr.json', 'az.json'], 'tr'), ['tr.json az.json', 'tr.json en.json']);
  assert.deepEqual(pairs(['pt_BR.json', 'pt.json', 'tr.json'], 'pt-BR'), ['pt_BR.json pt.json', 'pt_BR.json tr.json']);
  assert.throws(() => pairCatalogs([], 'not a tag'), /Unknown source language/);
});
test('translation files that were never created', () => {
  assert.deepEqual(pairs(['l/en/a.json', 'l/en/b.json', 'l/tr/a.json', 'l/az/a.json', 'l/az/b.json', 'k/en/c.json', 'k/de/c.json']),
    ['k/en/c.json k/de/c.json', 'l/en/a.json l/az/a.json', 'l/en/a.json l/tr/a.json', 'l/en/b.json l/az/b.json', 'l/en/b.json l/tr/b.json absent']);
});
test('country codes used as languages and unknown codes', () => {
  const { pairs: [cn], unknown } = pairCatalogs(['en.json', 'cn.json', 'xq.json']);
  assert.deepEqual([cn.target, cn.locale, unknown], ['cn.json', 'zh', ['xq.json']]);
});

function workspace(t, files) {
  const cwd = mkdtempSync(join(tmpdir(), 'dizelint-folder-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, name)), { recursive:true });
    writeFileSync(join(cwd, name), text);
  }
  return cwd;
}
const script = path => fileURLToPath(new URL('../' + path, import.meta.url));
const start = (file, cwd, args, env) => spawnSync(process.execPath, [script(file), ...args], { cwd, encoding:'utf8', env:{ ...process.env, GITHUB_STEP_SUMMARY:'', ...env } });
const files = {
  'l/en/a.json':'{"k":"{name}"}', 'l/en/b.json':'{"k":"x"}', 'l/tr/a.json':'{"k":"{ad}"}', 'l/az/a.json':'{"k":"{name}"}', 'l/az/b.json':'{"k":"y"}',
  'l/node_modules/en.json':'{}', 'l/node_modules/tr.json':'{', 'empty/x.json':'{}'
};

test('cli checks a folder and reports portable paths', t => {
  const cwd = workspace(t, files);
  const result = start('bin/dizelint.js', cwd, ['./l/', '--format', 'json']);
  assert.equal(result.status, 1, result.stderr);
  const found = JSON.parse(result.stdout).flatMap(r => r.issues.map(i => i.code + ' ' + r.target));
  assert.deepEqual(found, ['placeholder l/tr/a.json', 'missing l/tr/b.json']);
  writeFileSync(join(cwd, 'old.json'), result.stdout);
  assert.equal(start('bin/dizelint.js', cwd, ['l', '--baseline', 'old.json']).status, 0);
  assert.match(start('bin/dizelint.js', cwd, ['l', '--format', 'github']).stdout, /::error file=l\/en\/b.json,line=1,title=DizeLint::missing — translation file/);
});
test('cli keeps checking after a broken file and rejects unclear input', t => {
  const cwd = workspace(t, { ...files, 'l/az/a.json':'{' });
  const result = start('bin/dizelint.js', cwd, ['l']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /l\/az\/a.json:1/);
  assert.match(result.stdout, /placeholder/);
  for (const args of [['empty'], ['absent'], ['l', 'l/en/a.json'], ['l', '--locale', 'tr'], ['l', '--source-language', 'fr'], ['l/en/a.json', 'l/tr/a.json', '--source-language', 'en']]) {
    assert.equal(start('bin/dizelint.js', cwd, args).status, 2, args.join(' '));
  }
});
test('action checks a folder', t => {
  const cwd = workspace(t, files);
  const env = { GITHUB_WORKSPACE:cwd, INPUT_DIRECTORY:'l', INPUT_SOURCE:'', INPUT_TARGETS:'', 'INPUT_SOURCE-LANGUAGE':'en', INPUT_COVERAGE:'false' };
  const run = extra => start('review.cjs', cwd, [], { ...env, ...extra });
  const partial = run();
  assert.equal(partial.status, 1, partial.stderr);
  assert.match(partial.stdout, /::error file=l\/tr\/a.json,line=1/);
  assert.doesNotMatch(partial.stdout, /b.json,/);
  assert.match(run({ INPUT_COVERAGE:'true' }).stdout, /::error file=l\/en\/b.json,line=1.*does not exist/);
  assert.equal(run({ INPUT_SOURCE:'l/en/a.json' }).status, 2);
  assert.equal(run({ INPUT_DIRECTORY:'..' }).status, 2);
  assert.equal(start('review.cjs', cwd, ['l']).status, 1);
});
test('possible source languages and progress', () => {
  assert.deepEqual(languagesIn(['l/tr.json', 'l/en_US.json', 'l/en.json', 'l/index.json', 'k/pt-BR/x.json']), ['en', 'en-us', 'pt-br', 'tr']);
  assert.deepEqual(languagesIn(['l/app_en.arb', 'l/app_pt_BR.arb', 'l/intl_tr.json']), ['en', 'pt-br', 'tr']);
  const of = (a, b) => progress(check(JSON.stringify(a), JSON.stringify(b), { locale: 'ru' }));
  assert.deepEqual(of({ a: 'x', b: '{n}', c: { d: 'y', e: 'z' } }, { a: 'x', b: '{m}', f: 'extra' }), { ready: 1, checked: 4 });
  assert.deepEqual(of({ d_one: '{{count}} d', d_other: '{{count}} d' }, { d_one: '{{count}}', d_few: 'нет', d_other: '{{count}}' }), { ready: 2, checked: 2 });
});
test('finds translations in a folder below the originals', () => {
  const pairs = paths => pairCatalogs(paths).pairs.filter(pair => !pair.absent).map(({ source, target }) => source + ' ' + target);
  assert.deepEqual(pairs(['m/en.yml', 'm/crowdin/de.yml', 'm/js-en.yml', 'm/crowdin/js-de.yml']), ['m/en.yml m/crowdin/de.yml', 'm/js-en.yml m/crowdin/js-de.yml']);
  assert.deepEqual(pairs(['m/en.yml', 'm/de.yml', 'm/crowdin/de.yml']), ['m/en.yml m/de.yml']);
  assert.deepEqual(pairs(['en.json', 'x/en.json', 'x/de.json']), ['x/en.json x/de.json']);
});
test('names no paired file as unknown', () => assert.deepEqual(pairCatalogs(['en.yml', 'de.yml', 'js-en.yml', 'js-de.yml', 'xx.yml']).unknown, ['xx.yml']));
test('reads "tw" beside Chinese as Taiwan', () => {
  const locales = paths => pairCatalogs(paths).pairs.map(({ locale }) => locale);
  assert.deepEqual(locales(['en.json', 'cn.json', 'tw.json']).sort(), ['zh', 'zh-TW']);
  assert.deepEqual(locales(['en.json', 'tw.json']), ['tw']);
});
