import test from 'node:test';
import assert from 'node:assert/strict';
import { fixAll } from '../lib/fix.js';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../lib/check.js';
import { summarize, toMarkdown, toTable } from '../lib/summary.js';

const root = fileURLToPath(new URL('..', import.meta.url));
function project(t, files) {
  const cwd = mkdtempSync(join(tmpdir(), 'dizelint-summary-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, name)), { recursive:true });
    writeFileSync(join(cwd, name), text);
  }
  return {
    text: name => readFileSync(join(cwd, name), 'utf8'), path: name => join(cwd, name),
    run: (file, args = [], env = {}) => spawnSync(process.execPath, [join(root, file), ...args], { cwd, encoding:'utf8', env:{ ...process.env, GITHUB_STEP_SUMMARY:'', ...env } })
  };
}

test('rows add up the files of a language, least finished first', () => {
  const half = check('{"a":"{n}","b":"x"}', '{"a":"{m}","b":"y"}'), full = check('{"c":"x","d":"x"}', '{"c":"y","d":"z"}');
  const rows = summarize([{ label:'az', result:full }, { label:'tr', result:half }, { label:'tr', result:full }, { label:'de', checked:3 }]);
  assert.deepEqual(rows.map(r => [r.label, r.percent, r.broken, r.files, r.unreadable]), [['de', 0, 0, 1, 1], ['tr', 75, 1, 2, 0], ['az', 100, 0, 1, 0]]);
  assert.match(toTable(rows), /^Turkish \(tr\) +███████░░░ +75% +1 +0 +0$/m);
  assert.match(toMarkdown(rows), /^\| German · de \| ░{10} 0% \| 0 · 1 unreadable file \| 0 \| 0 \|$/m);
});
test('99.9 percent is not 100, and labels cannot break the table', () => {
  const issues = [{ code:'blank', severity:'error', pointer:'/a' }];
  assert.equal(summarize([{ label:'tr', result:{ checked:2000, issues } }])[0].percent, 99);
  assert.doesNotMatch(toMarkdown(summarize([{ label:'a|b<img>\nc', result:{ checked:0, issues:[] } }])).split('\n').at(-1), /<img|a\|b/);
});
test('--fix corrects only renamed variables and keeps the formatting', t => {
  const before = '\uFEFF{\r\n\t"a" : "Selam {ad}",\r\n\t"n": 9007199254740993, "b": "{x} {y}", "c": ""\r\n}\r\n';
  const p = project(t, { 'l/en.json':'{"a":"Hi {name}","n":9007199254740993,"b":"{p} {q}","c":"x"}', 'l/tr.json':before,
    'k/en.yml':'a: "{n}"\n', 'k/tr.yml':'a: "{m}"\n' });
  const result = p.run('bin/dizelint.js', ['l', '--fix', '--format', 'json']);
  assert.equal(result.status, 1);
  assert.equal(p.text('l/tr.json'), before.replace('{ad}', '{name}'));
  assert.deepEqual(JSON.parse(result.stdout)[0].issues.map(i => i.pointer), ['/b', '/c']);
  assert.match(result.stderr, /corrected 1 in l\/tr.json/);
  assert.match(p.run('bin/dizelint.js', ['l', '--fix']).stderr, /nothing to correct/);
  assert.equal(p.run('bin/dizelint.js', ['k', '--fix']).status, 0);
  assert.equal(p.text('k/tr.yml'), 'a: "{n}"\n');
});
test('--fix keeps quotes, comments and layout of PHP, YAML and JavaScript', () => {
  const run = (format, source, target) => fixAll(source, target, { format });
  assert.deepEqual(run('php', "<?php return ['a' => 'x :name', 'b' => ['c' => ':n']];", "<?php\nreturn [ // :ad\n  'a' => 'Ali\\'nin :ad',\n  'b' => [\"c\" => \":m \\n\" /* :m */],\n];"),
    { text:"<?php\nreturn [ // :ad\n  'a' => 'Ali\\'nin :name',\n  'b' => [\"c\" => \":n \\n\" /* :m */],\n];", count:2 });
  assert.equal(run('yaml', 'a: "%{n}"\nb: "%{n}"\n', 'a: &x   \'%{m}\'  # %{m}\nb: *x\n').text, 'a: &x   \'%{n}\'  # %{m}\nb: *x\n');
  assert.equal(run('js', 'export default { a: "{n}" }', "// {m}\nexport default {\n  a: '{m}' /* {m} */,\n}\n").text, "// {m}\nexport default {\n  a: '{n}' /* {m} */,\n}\n");
  // One text used where the source has two different variables cannot be right for both.
  const shared = "const x = '{m}'; export default { a: x, b: x }";
  assert.deepEqual(run('js', 'export default { a: "{n}", b: "{m}" }', shared), { text:shared, count:0 });
});
test('--fix leaves findings alone that are filtered or in the baseline', t => {
  const p = project(t, { 'en.json':'{"a":"{n}"}', 'tr.json':'{"a":"{m}"}' });
  writeFileSync(p.path('old.json'), p.run('bin/dizelint.js', ['en.json', 'tr.json', '--format', 'json']).stdout);
  p.run('bin/dizelint.js', ['en.json', 'tr.json', '--fix', '--only', 'missing']);
  p.run('bin/dizelint.js', ['en.json', 'tr.json', '--fix', '--baseline', 'old.json']);
  assert.equal(p.text('tr.json'), '{"a":"{m}"}');
});
test('table output and the summary of a workflow run', t => {
  const p = project(t, { 'l/en/a.json':'{"a":"{n}"}', 'l/en/b.json':'{"b":"x"}', 'l/tr/a.json':'{"a":"{n}"}', 'l/az/a.json':'{', 'l/az/b.json':'{"b":"y"}', 'sum.md':'' });
  const table = p.run('bin/dizelint.js', ['l', '--format', 'table']);
  assert.equal(table.status, 2);
  assert.match(table.stdout, /Turkish \(tr\) .* 50%/);
  assert.match(table.stdout, /Azerbaijani \(az\) .* 50% .*1 unreadable file/);
  const env = { GITHUB_WORKSPACE:p.path(''), GITHUB_STEP_SUMMARY:p.path('sum.md'), INPUT_DIRECTORY:'l', INPUT_SOURCE:'', INPUT_TARGETS:'' };
  p.run('review.cjs', [], { ...env, INPUT_SUMMARY:'false' });
  assert.equal(p.text('sum.md'), '');
  p.run('review.cjs', [], env);
  assert.match(p.text('sum.md'), /### DizeLint[^]*\| Turkish · tr \| █████░░░░░ 50% \| 0 \| 1 \| 0 \|/);
  assert.match(p.text('sum.md'), /Azerbaijani · az .* 50% .*1 unreadable file/);
});
