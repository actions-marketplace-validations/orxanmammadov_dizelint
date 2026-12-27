import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexHardcoded } from '../lib/hardcoded.js';

const catalog = [['common.save', 'Save'], ['common.name', 'Your name'], ['hint', 'Please save your work and sign in to the page. You can cancel, close or search.']];
function find(path, code, options = { every: true }) {
  const index = indexHardcoded(catalog);
  index.add(path, code);
  return index.finish(options).texts;
}
const texts = (path, code) => find(path, code).map(({ text }) => text);

test('finds texts in JSX, with the key that has them already', () => {
  const found = find('a.tsx', [
    'const Page = ({ a }: Props) => {',
    '  return <form title="Your name">',
    '    <button onClick={() => save({ id: "Not shown here" })}>Save</button>',
    '    <p>You have to <b>sign in</b> first &amp; wait</p>',
    '    <i className="Not a text">{a ? "Close" : `Cancel`}</i>',
    '  </form>;',
    '};'].join('\n'));
  assert.deepEqual(found.map(({ line, text, place, keys }) => [line, text, place, keys]), [
    [2, 'Your name', 'title', ['common.name']], [3, 'Save', undefined, ['common.save']],
    [4, 'You have to', undefined, undefined], [4, 'sign in', undefined, undefined], [4, 'first & wait', undefined, undefined],
    [5, 'Close', undefined, undefined], [5, 'Cancel', undefined, undefined]]);
});
test('leaves out names, code and texts that have a key', () => {
  assert.deepEqual(texts('a.tsx', '<div><b>GitHub</b><code>run this command</code><Trans i18nKey="x">You have <b>one</b> message</Trans><p translate="no">Some old words</p><i>{t("Save")}</i><i>12 %</i><i>{x === "Save" && y}</i><i>MIT</i><input placeholder="openid email" /></div>'), []);
});
test('types, comparisons and patterns are not elements', () => {
  const code = 'const a = <T,>(x: T) => x;\nconst f = <T extends object>(x: Array<string>) => { if (a < b && c > d) return /<b>Save it now</.test(x); };\nconst y = z as Map<string, Some>;\n// <b>Save it now</b>\n/* <b>Save it now</b> */\nexport default () => <b>Save it now</b>;';
  assert.deepEqual(find('a.tsx', code).map(({ line }) => line), [6]);
});
test('comments, types and unusual names between attributes', () => {
  assert.deepEqual(texts('a.tsx', 'export default () => <Box\n  // it\'s wide\n  $active={a}\n  /* it\'s */ {...rest}\n  icon=<b title="Your name" />\n><Select<Map<string, X>> label="Search" />&nbsp;\n<b>Save</b>{/* it\'s */}</Box>;'), ['Your name', 'Search', 'Save']);
});
test('finds messages in scripts', () => {
  assert.deepEqual(find('a.ts', "toast.error('Could not save the page');\nalert(t('x'));\nlog('Could not save the page');\ntoast.error('errors.save');\nshowToast(\"It's saved now\", 3)").map(({ line, place }) => [line, place]), [[1, 'toast.error()'], [5, 'showToast()']]);
});
test('reads Vue, Svelte, Astro and Angular files', () => {
  assert.deepEqual(texts('a.vue', '<template>\n<!-- Save it now --><a :title="\'Your name\'" :label="$t(\'x\')">Save</a>{{ ok ? "Close" : $t("Search") }}<i v-t="x">Cancel this</i>\n</template>\n<script>\nalert("Close the page")\n</script>\n<style>a { content: "Save it now" }</style>'), ['Your name', 'Save', 'Close', 'Close the page']);
  assert.deepEqual(texts('a.svelte', '<script>toast.info("Close the page")</script>\n{#if a}<b title="Your name">Save</b>{:else}{$t("Search")}{a ? "Cancel" : b}{/if}'), ['Close the page', 'Your name', 'Save', 'Cancel']);
  assert.deepEqual(texts('a.astro', '---\nconst x = "Save it now";\n---\n<br><h1>Search</h1>'), ['Search']);
  assert.deepEqual(texts('a.component.html', '@let first = second.value;\n@if (list().length < 3) {\n<b [title]="\'Your name\'" i18n>Save</b><b>Close</b>\n} @else {\n<b>{{ "Search" | translate }}</b><img alt="Save it" i18n-alt>\n}'), ['Your name', 'Close']);
  assert.deepEqual(texts('mail.html', '<!doctype html><html><p>Hello {{name}}, please sign in</p></html>'), []);
});
test('a comment hides a text', () => {
  assert.deepEqual(find('a.jsx', '<div>\n{/* dizelint-ignore */}\n<b>Save</b>\n<b>Close</b>\n</div>').map(({ line }) => line), [4]);
});
test('packages without translations and samples are left out, unless they are named', () => {
  const index = indexHardcoded(catalog);
  index.add('app/package.json', '{}'); index.add('site/package.json', '{}');
  index.add('app/a.jsx', '<b title={t("common.save")}>Close</b>');
  index.add('app/examples/a.jsx', '<b>Close</b>');
  index.add('site/a.jsx', '<b>Close</b>');
  const { texts, left } = index.finish();
  assert.deepEqual(texts.map(({ file }) => file), ['app/a.jsx']);
  assert.deepEqual([...left], [['site', 1]]);
  assert.equal(index.finish({ every: true }).texts.length, 3);
});
test('broken code does not take long', () => {
  const start = Date.now();
  for (const part of ['<a ', '<a>', '<a b={', '`${', '{"', '<T,', '<!--', '/[']) for (const path of ['a.tsx', 'a.vue', 'a.svelte', 'a.html']) find(path, '<template>{{ x }}' + part.repeat(3000) + '</template>');
  assert.ok(Date.now() - start < 8000, String(Date.now() - start));
});

const cli = fileURLToPath(new URL('../bin/dizelint.js', import.meta.url)), action = fileURLToPath(new URL('../review.cjs', import.meta.url));
function project(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'dizelint-hardcoded-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  for (const [path, text] of Object.entries(files)) write(path, text);
  return { write, run: (file, ...args) => spawnSync(process.execPath, [file, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, npm_command: '', GITHUB_ACTIONS: '', GITHUB_WORKSPACE: root } }) };
}
const files = { 'l/en.json': '{"save":"Save","sign":"Please sign in"}', 'l/tr.json': '{"save":"Kaydet","sign":"Lütfen giriş yapın"}', 'src/a.jsx': '<div title={t("sign")}>\n<b>Save</b>\n<b>Could not sign in</b></div>' };

test('dizelint hardcoded lists the texts', t => {
  const p = project(t, files), result = p.run(cli, 'hardcoded');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /src\/a\.jsx:2 {2}"Save" {2}→ save\n/);
  assert.match(result.stdout, /No language file has these:\n {2}src\/a\.jsx:3 {2}"Could not sign in"/);
  assert.match(result.stdout, /2 texts in 1 file are written in the code, 1 of them with a key already/);
  assert.equal(p.run(cli, 'hardcoded', '--strict').status, 1);
  assert.deepEqual(JSON.parse(p.run(cli, 'hardcoded', '--format', 'json').stdout)[0], { file: 'src/a.jsx', line: 2, text: 'Save', keys: ['save'] });
  assert.match(p.run(cli, 'hardcoded', '--ignore', 'a.jsx').stdout, /0 texts/);
  assert.match(p.run(cli, 'hardcoded', '--code', 'nowhere').stderr, /Cannot find nowhere/);
});
test('the rule reports only new texts, and only when it is chosen', t => {
  const p = project(t, files);
  assert.doesNotMatch(p.run(cli, 'l', '--code', 'src').stdout, /hardcoded/);
  assert.match(p.run(cli, 'l', '--only', 'hardcoded').stdout, /src\/a\.jsx:2 {2}warning {2}hardcoded \/Save — written in the code.*has the key save/);
  p.write('dizelint.config.json', '{"folders":["l"],"only":["hardcoded"],"code":["src"],"strict":true,"baseline":"dizelint.baseline.json"}');
  p.write('dizelint.baseline.json', '[]');
  assert.equal(p.run(cli).status, 1);
  assert.equal(p.run(cli, 'accept').status, 0);
  assert.equal(p.run(cli).status, 0);
  p.write('src/b.jsx', '<b>Sign in again</b>');
  const local = p.run(cli), remote = p.run(action);
  for (const { status, stdout } of [local, remote]) { assert.equal(status, 1); assert.match(stdout, /src\/b\.jsx/); assert.doesNotMatch(stdout, /src\/a\.jsx/); }
});
