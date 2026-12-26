import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/dizelint.js', import.meta.url));
function fixture(t, target = '{"name":"{user}"}') {
  const cwd = mkdtempSync(join(tmpdir(), 'dizelint-test-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  function write(name,text) { writeFileSync(join(cwd,name),text); }
  write('en.json','{"name":"{name}"}');
  write('tr.json',target);
  const run = (...args) => spawnSync(process.execPath, [cli,'en.json','tr.json',...args], { cwd, encoding:'utf8' });
  return { run, write };
}
test('baseline ignores moved lines but catches changed mismatches', t => {
  const { run, write } = fixture(t);
  const first = run('--format','json');
  assert.equal(first.status,1);
  write('old.json',first.stdout);
  write('tr.json','{\n\n"name":"{user}"}');
  assert.equal(run('--baseline','old.json').status,0);
  write('tr.json','{"name":"{new}"}');
  assert.equal(run('--baseline','old.json').status,1);
});
test('fails closed on invalid files and unknown rules', t => {
  const { run } = fixture(t, '{');
  for (const args of [[], ['--only','typo'], ['--baseline','en.json'], ['--format','unknown']]) {
    assert.equal(run(...args).status, 2);
  }
});
test('only strict mode fails on extras', t => {
  const { run } = fixture(t,'{"name":"{name}","extra":1}');
  assert.equal(run().status,0);
  assert.equal(run('--strict').status,1);
  assert.equal(run('--strict','--only','placeholder,icu').status,0);
});
test('github format escapes workflow delimiters', t => {
  const {run,write} = fixture(t);
  write('en.json','{"%0A\\n::warning::x":"x"}');
  const output = run('--format','github').stdout;
  assert.match(output,/::error file=tr.json,line=1,title=DizeLint::missing/);
  assert.match(output,/%250A/);
  assert.doesNotMatch(output,/\n::warning::x/);
});

test('plural rules follow the file name or --locale', t => {
  const { run, write } = fixture(t, '{"d_other":"{{count}} gün"}');
  write('en.json','{"d_one":"{{count}} day","d_other":"{{count}} days"}');
  assert.equal(run().status,1);
  assert.equal(run('--locale','ja').status,0);
  assert.equal(run('--locale','not a locale').status,2);
});
test('untranslated text is a warning in the cli and needs coverage in the action', t => {
  const { run, write } = fixture(t, '{"k":"Forgot your password?"}');
  write('en.json', '{"k":"Forgot your password?"}');
  assert.match(run().stdout, /warning {2}untranslated \/k — same text as the source/);
  assert.equal(run().status, 0);
  assert.equal(run('--strict').status, 1);
});
