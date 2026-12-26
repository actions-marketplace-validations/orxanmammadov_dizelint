import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { copiedCases, review, readCatalog } from './review.js';

const json = text => JSON.stringify({ seats: text });
const base = '{n, plural, one {# window seat} other {all # window seats}}';
const mixed = '{n, plural, one {# koltuk} other {all # koltuk}}';
const fixed = '{n, plural, one {# koltuk} other {# koltuğun tümü}}';

test('unchanged word next to a number yields an advisory in the matching case', () => {
  const [hint] = review(json(base), json(mixed));
  assert.deepEqual(hint, { code:'copied', severity:'warning', pointer:'/seats', labels:['other'] });
  assert.deepEqual(review(json(base), json(fixed)), []);
  assert.deepEqual(review(json(base), json(mixed), { copied:false }), []);
});
test('nested choices preserve context across reordered labels', () => {
  const a = '{v, select, x {' + base + '} other {Left}}';
  const b = '{v, select, other {Sol} x {' + mixed + '}}';
  assert.deepEqual(copiedCases(a, b), ['x / other']);
});
test('skips punctuation, short units and plain text', () => {
  for (const s of ['{n, plural, other {# kg}}', '{n, plural, other {# !}}', 'Same wording']) {
    assert.deepEqual(review(json(s),json(s)),[]);
  }
});
test('incomplete translations can enable key coverage separately', () => {
  assert.deepEqual(review(json(base), '{}'), []);
  assert.equal(review(json(base), '{}', { coverage:true })[0].code,'missing');
  assert.equal(review(json(base), json('No selector'))[0].code,'placeholder');
  assert.equal(review(json(base), json('{n, plural, one {bad}}'))[0].code,'icu');
});
test('only workspace JSON files are read', () => {
  assert.throws(() => readCatalog('examples','../package.json'),/inside the workspace/);
  assert.throws(() => readCatalog('.', 'README.md'),/relative/);
});
test('action works in a clean workspace with spaces in filenames and no dependencies', t => {
  const cwd = mkdtempSync(join(tmpdir(),'dizelint-action-'));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  copyFileSync('review.cjs', join(cwd,'review.cjs'));
  writeFileSync(join(cwd,'en.json'),json(base));
  writeFileSync(join(cwd,'tr test.json'),json(mixed));
  writeFileSync(join(cwd,'az.json'),json(fixed));
  const env = { ...process.env, GITHUB_STEP_SUMMARY:'', GITHUB_WORKSPACE:cwd, INPUT_SOURCE:'en.json',
    INPUT_TARGETS:'tr test.json\r\naz.json', INPUT_COPIED:'true', INPUT_COVERAGE:'false', INPUT_SYNTAX:'auto' };
  const run = () => spawnSync(process.execPath,['review.cjs'],{env,cwd,encoding:'utf8'});
  const result = run();
  assert.equal(result.status,0);
  assert.match(result.stdout,/::warning file=tr test.json,title=DizeLint::\/seats/);
  assert.match(result.stdout,/az.json · 0 findings/);
  assert.doesNotMatch(result.stdout,/koltuk/);
  writeFileSync(join(cwd,'az.json'),json('{wrong}'));
  assert.equal(run().status,1);
  writeFileSync(join(cwd,'az.json'),'{');
  assert.equal(run().status,2);
});
test('committed action matches the source', () => {
  const build = spawnSync(process.execPath, ['build-review.js','--check'],{ encoding:'utf8' });
  assert.equal(build.status,0,build.stderr);
  assert.match(readFileSync('action.yml','utf8'),/main: review\.cjs/);
});
