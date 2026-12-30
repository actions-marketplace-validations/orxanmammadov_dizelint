import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function project(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'dizelint-start-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = files => { for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), typeof text === 'string' ? text : JSON.stringify(text, null, 2) + '\n'); } };
  const run = (file, args, cwd = root) => spawnSync(process.execPath, [fileURLToPath(new URL('../' + file, import.meta.url)), ...args], { cwd, encoding: 'utf8', env: { ...process.env, npm_command: '', GITHUB_BASE_REF: '', GITHUB_STEP_SUMMARY: '', GITHUB_WORKSPACE: root } });
  write(files);
  return { root, write, read: path => readFileSync(join(root, path), 'utf8'), has: path => existsSync(join(root, path)), cli: (...args) => run('bin/dizelint.js', args), action: () => run('review.cjs', []), below: (folder, ...args) => run('bin/dizelint.js', args, join(root, folder)) };
}
const en = { hi: 'Hi {name}', bye: 'Bye {name}', open: 'Open' };
const app = { 'src/l/en.json': en, 'src/l/tr.json': { hi: 'Selam {ad}', bye: 'Hoşça kal {name}' }, 'src/l/de.json': { hi: 'Hallo', bye: 'Tschüss {name}', open: 'Öffnen' }, 'package.json': { name: 'x' },
  'test/fixtures/en.json': { a: '{x}' }, 'test/fixtures/tr.json': { a: 'x' } };

test('without arguments it finds the texts and explains what is broken', t => {
  const p = project(t, app), { stdout, status } = p.cli();
  assert.equal(status, 1);
  assert.match(stdout, /2 languages, compared with src\/l\/en\.json/);
  assert.match(stdout, /2 broken translations/);
  assert.match(stdout, /src\/l\/de\.json:2 {2}\{name\} is missing {2}\(this text is broken in 1 more language\)\n {4}original {2}Hi \{name\}\n {4}German {4}Hallo/);
  assert.match(stdout, /1 text is not translated yet/);
  assert.match(stdout, /dizelint --fix/);
  assert.doesNotMatch(stdout, /fixtures/);
  // Texts that are only missing are no reason to fail at the first look.
  p.write({ 'src/l/tr.json': { hi: 'Selam {name}' }, 'src/l/de.json': {} });
  const clean = p.cli();
  assert.equal(clean.status, 0);
  assert.match(clean.stdout, /No broken translations/);
});
test('other options work without a folder, but nothing is removed', t => {
  const p = project(t, app);
  assert.match(p.cli('--only', 'missing').stdout, /src\/l\/tr\.json:\d+ {2}error {2}missing \/open/);
  const fix = p.cli('--fix');
  assert.equal(fix.status, 1);
  assert.match(fix.stdout, /^Corrected 1 text\. Review[^\n]*\n\nDizeLint · 2 languages/);
  assert.doesNotMatch(fix.stdout, /missing \/open/);
  assert.match(p.read('src/l/tr.json'), /Selam \{name\}/);
  assert.match(p.cli('--prune').stderr, /name the folder/);
  assert.match(p.cli('-v').stdout, /^\d+\.\d+\.\d+\n$/);
  const empty = project(t, { 'a.txt': '' });
  assert.match(empty.cli().stderr, /No translations found here/);
  assert.equal(empty.cli().status, 2);
});
test('samples are used when a project has nothing else', t => {
  assert.match(project(t, { 'examples/en.json': en, 'examples/tr.json': en }).cli().stdout, /examples\/en\.json/);
});
test('init sets up a check that only reports new problems', t => {
  const p = project(t, { ...app, '.git/config': '[remote "origin"]\n\turl = git@github.com:a/b.git\n' });
  const first = p.cli('init');
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(p.read('dizelint.config.json')), { folders: ['src/l'], only: ['duplicate', 'type', 'placeholder', 'icu', 'tag', 'number', 'opposite', 'foreign', 'link'], baseline: 'dizelint.baseline.json' });
  assert.match(p.read('.github/workflows/translations.yml'), /orxanmammadov\/dizelint@v0/);
  assert.equal(p.action().status, 0);
  const calm = p.cli();
  assert.equal(calm.status, 0);
  assert.match(calm.stdout, /2 known, not listed/);
  p.write({ 'src/l/tr.json': { hi: 'Selam {ad}', bye: 'Hoşça kal {ad}' } });
  assert.equal(p.action().status, 1);
  const worse = p.cli();
  assert.equal(worse.status, 1);
  assert.match(worse.stdout, /placeholder \/bye/);
  assert.doesNotMatch(worse.stdout, /placeholder \/hi/);
  assert.match(p.cli('accept').stdout, /3 findings are in dizelint\.baseline\.json/);
  assert.equal(p.cli().status, 0);
  assert.equal(p.action().status, 0);
  const config = p.read('dizelint.config.json');
  assert.match(p.cli('init').stderr, /already here, nothing was changed/);
  assert.equal(p.read('dizelint.config.json'), config);
});
test('init never overwrites, and knows other hosts and subfolders', t => {
  const mine = 'name: mine\n', p = project(t, { ...app, '.git/config': '', '.github/workflows/translations.yml': mine });
  assert.match(p.below('src', 'init').stderr, /main folder of the repository/);
  assert.match(p.cli('init').stdout, /workflows\/dizelint\.yml +checks every pull request/);
  assert.equal(p.read('.github/workflows/translations.yml'), mine);
  assert.match(p.read('.github/workflows/dizelint.yml'), /orxanmammadov\/dizelint@v0/);
  const set = project(t, { ...app, '.git/config': '', '.github/workflows/translations.yml': 'uses: orxanmammadov/dizelint@v0\n' });
  assert.match(set.cli('init').stdout, /was there before and stays/);
  assert.equal(set.has('.github/workflows/dizelint.yml'), false);
  const other = project(t, { ...app, '.git/config': '\turl = https://bitbucket.org/a/b.git\n' });
  assert.match(other.cli('init').stdout, /not on GitHub/);
  assert.equal(other.has('.github'), false);
  const old = project(t, { ...app, 'dizelint.baseline.json': '[]' });
  assert.equal(old.cli('init').status, 2);
  assert.equal(old.read('dizelint.baseline.json'), '[]');
  assert.equal(old.has('dizelint.config.json'), false);
  assert.match(old.cli('accept').stderr, /needs the settings/);
  const clean = project(t, { 'l/en.json': en, 'l/tr.json': en });
  clean.cli('init', 'l/');
  assert.deepEqual(JSON.parse(clean.read('dizelint.config.json')).folders, ['l']);
  assert.equal(clean.has('dizelint.baseline.json'), false);
  // A folder with the name of a command stays a folder.
  assert.match(project(t, { 'init/en.json': en, 'init/tr.json': en }).cli('init').stdout, /1 translations/);
});
test('a known problem of the source stays known for a new language', t => {
  const twice = '{"a":"One","a":"Two"}', p = project(t, { 'l/en.json': twice, 'l/tr.json': '{"a":"İki"}', '.git/config': '' });
  p.cli('init');
  assert.equal(p.cli().status, 0);
  p.write({ 'l/az.json': '{"a":"İki"}' });
  assert.equal(p.cli().status, 0);
  assert.equal(p.action().status, 0);
});
test('init includes the code that shows the texts', t => {
  const p = project(t, { ...app, 'src/ui/a.js': "t('hi', { x })\nt('open')\n", 'src/b.vue': "{{ $t('bye', { name }) }}", 'test/c.js': "t('hi')", 'tools/d.js': 'console.log(1)' });
  const first = p.cli('init');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /for src\/l and the code in src\b/);
  const settings = JSON.parse(p.read('dizelint.config.json'));
  assert.deepEqual(settings.code, ['src']);
  assert.ok(settings.only.includes('unfilled') && settings.only.includes('undefined'));
  assert.match(p.read('dizelint.baseline.json'), /"unfilled"/);
  assert.equal(p.cli().status, 0);
  assert.equal(p.action().status, 0);
  p.write({ 'src/ui/n.js': "t('bye', { nam })" });
  assert.match(p.cli().stdout, /src\/ui\/n\.js:1 {2}error {2}unfilled \/bye/);
  assert.equal(p.action().status, 1);
});
test('init leaves the code out when nothing uses the texts, or on request', t => {
  const quiet = project(t, app);
  assert.doesNotMatch(quiet.cli('init').stdout, /code in/);
  assert.equal(JSON.parse(quiet.read('dizelint.config.json')).code, undefined);
  const off = project(t, { ...app, 'src/a.js': "t('open')" });
  off.cli('init', '--code', 'none');
  const settings = JSON.parse(off.read('dizelint.config.json'));
  assert.equal(settings.code, undefined);
  assert.ok(!settings.only.includes('unfilled'));
  const own = project(t, { ...app, 'public/build/a.js': "t('open')", 'docs/a.mdx': "t('open')", 'app/a.js': "t('open')", 'web/x/b.js': "t('open')" });
  own.cli('init');
  assert.deepEqual(JSON.parse(own.read('dizelint.config.json')).code, ['app', 'web/x']);
});
