import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gitlabJob } from '../lib/gitlab.js';

const cli = resolve('bin/dizelint.js'), { version, bin } = JSON.parse(readFileSync('package.json', 'utf8'));

test('writes a report for GitLab, and "init" shows the job for it', t => {
  const root = mkdtempSync(join(tmpdir(), 'dizelint-gitlab-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'l')); mkdirSync(join(root, '.git'));
  writeFileSync(join(root, '.git/config'), '[remote "origin"]\n\turl = git@gitlab.example.com:team/app.git\n');
  writeFileSync(join(root, 'l/en.json'), '{\n  "a": "Hi {name}",\n  "b": "Bye"\n}\n');
  writeFileSync(join(root, 'l/tr.json'), '{\n  "a": "Selam {ad}"\n}\n');
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  const { status, stdout } = run('--format', 'gitlab', 'l'), report = JSON.parse(stdout);
  assert.equal(status, 1);
  assert.deepEqual(report.map(({ check_name, severity, location }) => [check_name, severity, location.path, location.lines.begin]).sort(), [['missing', 'major', 'l/tr.json', 1], ['placeholder', 'major', 'l/tr.json', 2]]);
  assert.match(report.find(({ check_name }) => check_name === 'placeholder').description, /^a — .*\{name\}/);
  assert.equal(new Set(report.map(({ fingerprint }) => fingerprint)).size, 2);
  // The same finding keeps its fingerprint on another line.
  writeFileSync(join(root, 'l/tr.json'), '{\n\n\n  "a": "Selam {ad}"\n}\n');
  assert.deepEqual(JSON.parse(run('--format', 'gitlab', 'l').stdout).map(({ fingerprint }) => fingerprint).sort(), report.map(({ fingerprint }) => fingerprint).sort());
  const init = run('init');
  assert.equal(init.status, 0, init.stderr);
  assert.match(init.stdout, /add this to \.gitlab-ci\.yml:\n\n {2}translations:\n/);
  assert.ok(!readdirSync(root).includes('.github'));
  assert.equal(run('--format', 'gitlab').stdout, '[]\n');
});
test('the documents name this version and this job', () => {
  for (const file of readdirSync('docs').filter(name => name.endsWith('.md'))) for (const [pin] of readFileSync('docs/' + file, 'utf8').matchAll(/(?:dizelint@v?|rev: v)\d+\.\d+\.\d+/g)) assert.ok(pin.endsWith(version), file + ' has ' + pin);
  assert.ok(readFileSync('docs/other-ci.md', 'utf8').replaceAll('\r\n', '\n').includes(gitlabJob(version)));
  assert.match(readFileSync('.pre-commit-hooks.yaml', 'utf8'), new RegExp('entry: ' + Object.keys(bin)[0]));
});
