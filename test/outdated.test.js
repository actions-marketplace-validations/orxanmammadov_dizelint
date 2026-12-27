import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPair } from '../lib/check.js';
import { question, readAnswer } from '../lib/meaning.js';
import { differentVersions, followSource, reworded, suspects, unchangedSince, wordDiff } from '../lib/outdated.js';
import { excerpts } from '../lib/history.js';
import { changesOf, earlierPath } from '../lib/github.js';

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'dizelint-past-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let day = 0;
  const git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
    { cwd: root, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_DATE: '2026-01-' + String(day).padStart(2, '0') + 'T12:00:00Z', GIT_COMMITTER_DATE: '2026-01-' + String(day).padStart(2, '0') + 'T12:00:00Z' } }).toString();
  git('init', '-q', '-b', 'main');
  const write = files => { for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), typeof text === 'string' ? text : JSON.stringify(text, null, 2) + '\n'); } };
  const run = (file, args, env = {}) => spawnSync(process.execPath, [fileURLToPath(new URL('../' + file, import.meta.url)), ...args],
    { cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_BASE_REF: '', GITHUB_STEP_SUMMARY: '', GITHUB_WORKSPACE: root, ...env } });
  return { root, git, write, commit: files => { day++; write(files); git('add', '-A'); git('commit', '-qm', 'day ' + day); }, cli: (...args) => run('bin/dizelint.js', args), run };
}
const outdated = result => JSON.parse(result.stdout).flatMap(r => r.issues.filter(i => i.code === 'outdated').map(i => [r.locale ?? r.target, i.pointer, i.before, i.since]));

test('a changed wording is not a typo, a variable or an article', () => {
  assert.ok(reworded('Export image', 'Export'));
  assert.ok(reworded('Enable alerts', 'Disable alerts'));
  assert.ok(reworded('Sign in', 'Sign up'));
  for (const [a, b] of [['Save changes', 'Save changes.'], ['Recieve mail', 'Receive mail'], ['Log in', 'Login'], ['Hi {name}', 'Hi {{ user }}'], ['%d files', '%1$d Files'], ['Create a list', 'Create list'], ['<b>Bold</b> text', 'bold text'], ["Don't", 'Don’t']])
    assert.ok(!reworded(a, b), a);
});
test('finds translations of an earlier source text', t => {
  const p = project(t);
  p.commit({ 'l/en.json': { a: 'Delete account', b: 'Save', c: 'Old title', d: { e: 'Share' } }, 'l/tr.json': { a: 'Hesabı sil', b: 'Kaydet', c: 'Eski başlık', d: { e: 'Paylaş' } }, 'l/de.json': { a: 'Konto löschen', b: 'Speichern', c: 'Alter Titel', d: { e: 'Teilen' } } });
  p.commit({ 'l/en.json': { a: 'Deactivate account', b: 'Save', c: 'New title', d: { e: 'Share' }, f: 'New' } });
  p.commit({ 'l/de.json': { a: 'Konto löschen', b: 'Speichern', c: 'Neuer Titel', d: { e: 'Teilen' }, f: 'Neu' } });
  assert.deepEqual(outdated(p.cli('l', '--outdated', '--format', 'json')), [['l/de.json', '/a', 'Delete account', '2026-01-02'], ['l/tr.json', '/a', 'Delete account', '2026-01-02'], ['l/tr.json', '/c', 'Old title', '2026-01-02']]);
  const { stdout, status } = p.cli('l', '--only', 'outdated');
  assert.equal(status, 0);
  assert.match(stdout, /2 source texts changed[\s\S]*en\.json:2 {2}\/a {2}2026-01-02\n {4}was {2}Delete account\n {4}now {2}Deactivate account\n {4}2 languages: de, tr\n/);
  assert.equal(p.cli('l', '--only', 'outdated', '--strict').status, 1);
  assert.match(p.cli('l', '--only', 'outdated', '--format', 'github').stdout, /::warning file=l\/en\.json,line=2,title=DizeLint::outdated \/a — still translated as "Delete account" in 2 languages: de, tr/);
  // Without the option nothing asks Git.
  assert.deepEqual(outdated(p.cli('l', '--format', 'json')), []);
});
test('a translation that was updated together with the source is fine', t => {
  const p = project(t);
  p.commit({ 'l/en.json': { a: 'One thing' }, 'l/tr.json': { a: 'Bir şey' }, 'l/de.json': { a: 'Ein Ding' } });
  p.commit({ 'l/en.json': { a: 'Another thing' }, 'l/tr.json': { a: 'Başka bir şey' } });
  assert.deepEqual(outdated(p.cli('l', '--outdated', '--format', 'json')).map(i => i[0]), ['l/de.json']);
});
test('accepted findings return when the source changes again', t => {
  const p = project(t);
  p.commit({ 'l/en.json': { a: 'One thing' }, 'l/tr.json': { a: 'Bir şey' } });
  p.commit({ 'l/en.json': { a: 'Another thing' } });
  p.write({ 'ok.json': p.cli('l', '--outdated', '--format', 'json').stdout });
  assert.deepEqual(outdated(p.cli('l', '--outdated', '--format', 'json', '--baseline', 'ok.json')), []);
  p.commit({ 'l/en.json': { a: 'Third thing' } });
  assert.equal(outdated(p.cli('l', '--outdated', '--format', 'json', '--baseline', 'ok.json')).length, 1);
});
test('a source text that came back, or held a translation by mistake, is fine', t => {
  const p = project(t);
  p.commit({ 'l/en.json': { a: 'Delete account', b: 'Correct' }, 'l/tr.json': { a: 'Hesabı sil', b: 'x' } });
  p.commit({ 'l/en.json': { a: 'Remove profile', b: 'Doğru' }, 'l/tr.json': { a: 'Hesabı sil', b: 'Doğru' } });
  p.commit({ 'l/en.json': { a: 'Delete account', b: 'Correct' } });
  assert.deepEqual(outdated(p.cli('l', '--outdated', '--format', 'json')).filter(([, key]) => key === '/a'), []);
});
test('reads edits that are not committed, renamed files, layout changes and moved lines', t => {
  const p = project(t);
  p.commit({ 'old/en.json': { a: 'Delete account', b: 'Save all' }, 'old/tr.json': { a: 'Hesabı sil', b: 'Hepsini kaydet' } });
  p.git('mv', 'old', 'new');
  p.commit({});
  p.commit({ 'new/tr.json': JSON.stringify({ x: 'y', a: 'Hesabı sil', b: 'Hepsini kaydet' }, null, 6) });
  p.write({ 'new/en.json': { a: 'Deactivate account', b: 'Save all' } });
  assert.deepEqual(outdated(p.cli('new', '--outdated', '--format', 'json')), [['new/tr.json', '/a', 'Delete account', undefined]]);
  assert.match(p.cli('new', '--outdated').stdout, /\/a {2}not committed/);
});
test('follows a text over several lines', t => {
  const p = project(t), xml = (...lines) => '<resources>\n  <string name="a">' + lines.join('\n    ') + '</string>\n</resources>\n';
  p.commit({ 'values/strings.xml': xml('Welcome here.', 'Please read this.'), 'values-tr/strings.xml': xml('Hoş geldin.', 'Bunu oku.'), 'values-de/strings.xml': xml('Willkommen.', 'Lies das.') });
  p.commit({ 'values/strings.xml': xml('Welcome here.', 'Skip this page.') });
  p.commit({ 'values-de/strings.xml': xml('Willkommen.', 'Überspringe das.') });
  assert.deepEqual(outdated(p.cli('.', '--outdated', '--format', 'json')).map(i => i[0]), ['values-tr/strings.xml']);
});
test('works in other formats', t => {
  const p = project(t);
  const catalog = en => JSON.stringify({ sourceLanguage: 'en', strings: { k: { localizations: { en: { stringUnit: { state: 'translated', value: en } }, tr: { stringUnit: { state: 'translated', value: 'Hesabı sil' } } } } }, version: '1.0' }, null, 2);
  p.commit({ 'values/strings.xml': '<resources>\n  <string name="a">Delete account</string>\n  <plurals name="n">\n    <item quantity="one">%d old file</item>\n    <item quantity="other">%d old files</item>\n  </plurals>\n</resources>\n',
    'values-ru/strings.xml': '<resources>\n  <string name="a">Удалить</string>\n  <plurals name="n">\n    <item quantity="one">%d файл</item>\n    <item quantity="few">%d файла</item>\n    <item quantity="other">%d файлов</item>\n  </plurals>\n</resources>\n',
    'y/en.yml': 'en:\n  a: Delete account\n', 'y/tr.yml': 'tr:\n  a: Hesabı sil\n', 'A.xcstrings': catalog('Delete account') });
  p.commit({ 'values/strings.xml': readFileSync(join(p.root, 'values/strings.xml'), 'utf8').replace('Delete account', 'Close account').replaceAll('old file', 'archived file'), 'y/en.yml': 'en:\n  a: Close account\n', 'A.xcstrings': catalog('Close account') });
  assert.deepEqual(outdated(p.cli('.', '--outdated', '--format', 'json')).map(([where, key]) => where + key).sort(),
    ['tr/k', 'values-ru/strings.xml/a', 'values-ru/strings.xml/n/few', 'values-ru/strings.xml/n/one', 'values-ru/strings.xml/n/other', 'y/tr.yml/a'].sort());
});
test('a pull request answers for its own changes', t => {
  const p = project(t);
  p.commit({ 'l/en.json': { a: 'First text', b: 'Second text' }, 'l/tr.json': { a: 'Birinci', b: 'İkinci' }, 'dizelint.config.json': { folders: ['l'], outdated: true } });
  p.commit({ 'l/en.json': { a: 'Changed before', b: 'Second text' } });
  p.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  p.commit({ 'l/en.json': { a: 'Changed before', b: 'Changed here' } });
  assert.deepEqual(outdated(p.cli('l', '--since', 'origin/main', '--format', 'json')).map(i => i[1]), ['/b']);
  const action = env => p.run('review.cjs', [], { INPUT_DIRECTORY: 'l', ...env }).stdout.match(/::warning .*/g) ?? [];
  assert.deepEqual(action({ GITHUB_BASE_REF: 'main' }), ['::warning file=l/en.json,line=3,title=DizeLint::/b — still translated as "Second text" in tr']);
  assert.equal(action({}).length, 2);
  assert.equal(action({ INPUT_OUTDATED: 'false' }).length, 0);
});
test('explains what is missing', t => {
  const p = project(t);
  p.commit({ 'l/en.json': { a: 'One' }, 'l/tr.json': { a: 'Bir' } });
  p.commit({ 'l/en.json': { a: 'Two' } });
  assert.match(p.cli('l', '--outdated', '--since', '--help').stderr, /DizeLint — /);
  assert.equal(p.cli('l', '--outdated', '--since', 'nowhere').status, 2);
  assert.match(p.cli('l', '--since', 'main').stderr, /--since needs --outdated/);
  execFileSync('git', ['clone', '-q', '--depth', '1', 'file://' + p.root.replaceAll('\\', '/'), join(p.root, 'cut')], { stdio: 'pipe' });
  const cut = p.cli('cut/l', '--outdated');
  assert.equal(cut.status, 2);
  assert.match(cut.stderr, /fetch-depth: 0/);
});
test('common paraphrases are left out, small words with a meaning are not', () => {
  for (const [a, b] of [['Which database do you want to use?', 'Which database would you like to use?'], ['Are you sure want to delete it?', 'Are you sure you want to delete it?'], ["Can't save", 'Could not save'], ['Sign in', 'Log in'], ['Open preferences', 'Open settings'], ['Please select a file', 'Choose the file'], ["It's ready", 'It is ready']])
    assert.ok(!reworded(a, b), a);
  for (const [a, b] of [['Can save', "Can't save"], ['Import to file', 'Import from file'], ['Delete events', 'Delete all events'], ['File was deleted', 'File will be deleted'], ['Sign in', 'Sign out'], ['Delete', 'Remove'], ['Delete all events?', 'Delete all events? This is permanent.'], ['Do you want to stop?', 'Do you not want to stop?'], ['The', 'A']])
    assert.ok(reworded(a, b), a);
});
test('compares versions without Git', async () => {
  const [now, target] = readPair('{"a":"Close account","b":"Same","c":"New key","d":"Back","e":"Third"}', '{"a":"Sil","b":"Aynı","c":"Yeni","d":"Geri","e":"Üç"}');
  const older = text => readPair(text, '{}')[0], history = followSource(now);
  history.add(now, 'v4');
  history.add(older('{"a":"Close account","b":"Same","d":"Other","e":"Second"}'), 'v3');
  history.add(older('{"a":"Delete account","b":"Same","d":"Back","e":"First"}'), 'v2');
  history.add(older('{"b":"Same"}'), 'v1');
  const items = suspects(now, target, history.changes);
  assert.deepEqual(items.map(({ path, before, id }) => [path[0], before, id]), [['a', 'Delete account', 'v3'], ['e', 'Second', 'v4']]);
  // "a" was translated again after v3, "e" stayed.
  const then = { v4: '{"a":"Sil","e":"Üç"}', v3: '{"a":"Eski","e":"Üç"}' };
  assert.deepEqual((await unchangedSince(items, ['v4', 'v3', 'v2', 'v1'], async id => then[id] ? readPair('{}', then[id])[1] : null)).map(item => item.path[0]), ['e']);
});
test('a few versions answer for many texts', async () => {
  const ids = Array.from({ length: 64 }, (_, i) => 'v' + i), items = ids.map((id, i) => ({ id, path: ['k' + i], node: { value: 'x' } }));
  // The translation dates from v40, so everything that changed later is outdated.
  let loads = 0;
  const load = async id => { loads++; return Number(id.slice(1)) <= 40 ? { items: new Map(items.map(item => [item.path[0], { value: 'x' }])) } : null; };
  assert.equal((await unchangedSince(items, ids, load)).length, 41);
  assert.ok(loads <= 8, String(loads));
});
test('follows a moved file on GitHub', async () => {
  const commit = (sha, parent) => ({ sha, commit: { committer: { date: '2026-01-01T00:00:00Z' } }, parents: parent ? [{ sha: parent }] : [] });
  const asked = [], get = async url => {
    asked.push(url);
    const at = new URL(url), path = at.searchParams.get('path');
    const body = at.pathname.endsWith('/commits/b') ? { files: [{ filename: 'new/en.json', previous_filename: 'old/en.json' }] } : path === 'new/en.json' ? [commit('c', 'b'), commit('b', 'a')] : at.searchParams.get('sha') === 'a' ? [commit('a')] : [];
    return { ok: true, json: async () => body };
  };
  assert.deepEqual((await changesOf({ owner: 'o', name: 'n', branch: 'main' }, 'new/en.json', get)).map(({ id, path }) => [id, path]), [['c', 'new/en.json'], ['b', 'new/en.json'], ['a', 'old/en.json']]);
  assert.equal(asked.length, 3);
  assert.equal(earlierPath('new/tr.json', 'new/en.json', 'old/en.json'), 'old/tr.json');
  assert.equal(earlierPath('p/x/l/tr/a.json', 'p/x/l/en/a.json', 'l/en/a.json'), 'l/tr/a.json');
  assert.equal(earlierPath('A.xcstrings', 'A.xcstrings', 'B/A.xcstrings'), 'B/A.xcstrings');
});
test('reads only the versions that differ', async () => {
  const texts = Array.from({ length: 200 }, (_, i) => i < 70 ? 'c' : i < 71 ? 'b' : i < 180 ? 'a' : null);
  let loads = 0;
  const found = await differentVersions(200, async i => { loads++; return texts[i]; });
  // Both neighbours of every change are read.
  for (const i of [0, 69, 70, 71, 179, 180, 199]) assert.ok(found.some(([at, text]) => at === i && text === texts[i]), String(i));
  assert.ok(loads < 30, String(loads));
  assert.deepEqual(await differentVersions(0), []);
  assert.deepEqual(await differentVersions(1, async () => 'x'), [[0, 'x']]);
});
test('keeps what it has when GitHub allows no more requests, and follows a moved folder', async () => {
  const commit = (sha, parent) => ({ sha, commit: { committer: { date: '2026-01-01T00:00:00Z' } }, parents: parent ? [{ sha: parent }] : [] });
  const limit = { ok: false, status: 403, headers: new Headers({ 'x-ratelimit-remaining': '0' }) };
  const answer = body => ({ ok: true, json: async () => body }), repository = { owner: 'o', name: 'n', branch: 'main' };
  const cut = await changesOf(repository, 'l', async url => /page=1&/.test(url) ? answer(Array.from({ length: 100 }, (_, i) => commit('c' + i, 'p'))) : limit);
  assert.equal(cut.length, 100);
  assert.equal(cut.cut.code, 'limit');
  await assert.rejects(changesOf(repository, 'l', async () => limit), { code: 'limit' });
  const moved = await changesOf(repository, 'lang/en', async url => answer(/commits\/b/.test(url) ? { files: [{ filename: 'x', previous_filename: 'y' }, { filename: 'lang/en/a.php', previous_filename: 'res/lang/en/a.php' }] } : url.includes('path=lang%2Fen') ? [commit('b', 'a')] : [commit('a')]));
  assert.deepEqual(moved.map(item => item.path), ['lang/en', 'res/lang/en']);
  assert.equal(earlierPath('lang/tr/a.php', 'lang/en/', 'res/lang/en/'), 'res/lang/tr/a.php');
});
test('a program can judge the meaning', t => {
  const p = project(t);
  p.commit({ 'l/en.json': { a: 'Delete event', b: 'Hello there', c: 'One' }, 'l/tr.json': { a: 'Etkinliği sil', b: 'Merhaba', c: 'Bir' }, 'l/de.json': { a: 'Ereignis löschen', b: 'Hallo', c: 'Eins' } });
  p.commit({ 'l/en.json': { a: 'Delete event forever', b: 'Hi to you', c: 'Two' } });
  p.write({ 'judge.cjs': "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{require('fs').writeFileSync('asked.txt',s);console.log('Sure!\\n1: changed\\n**2**: same')})", 'silent.cjs': '' });
  const result = p.cli('l', '--only', 'outdated', '--format', 'json', '--judge', 'node judge.cjs');
  assert.deepEqual(outdated(result).map(i => i[0] + i[1]).sort(), ['l/de.json/a', 'l/de.json/c', 'l/tr.json/a', 'l/tr.json/c']);
  assert.match(result.stderr, /no answer for 1 texts[\s\S]*same meaning: l\/en\.json:3 \/b/);
  // Asked once, not once per language.
  assert.equal(readFileSync(join(p.root, 'asked.txt'), 'utf8').match(/old: "Hello there"/g).length, 1);
  assert.equal(p.cli('l', '--only', 'outdated', '--judge', 'node silent.cjs').status, 2);
  assert.equal(p.cli('l', '--only', 'outdated', '--judge', 'node missing.cjs').status, 2);
  assert.match(p.cli('l', '--judge', 'x').stderr, /--judge needs --outdated/);
});
test('reads answers in common layouts', () => {
  assert.deepEqual([...readAnswer('1: same\n2. Changed\n- 3 - same\n| 4 | same |\n**5:** same\n6: maybe\n9: same\n1: changed', 6)], [[0, false], [1, false], [2, true], [3, true], [4, true]]);
  assert.equal(readAnswer('All of them mean the same.', 3).size, 0);
  assert.match(question([{ before: 'a\n2: same', after: 'b' }]), /old: "a\\n2: same"/);
});
test('shows what differs', () => {
  assert.deepEqual(wordDiff('Export image', 'Export'), [[{ text: 'Export', changed: false }, { text: ' image', changed: true }], [{ text: 'Export', changed: false }]]);
  const [was, now] = excerpts('x'.repeat(300) + ' old end', 'x'.repeat(300) + ' new end');
  assert.ok(was.startsWith('…') && was.endsWith('old end') && now.endsWith('new end'));
});
