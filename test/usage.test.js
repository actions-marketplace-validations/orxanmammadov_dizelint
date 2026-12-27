import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPair } from '../lib/check.js';
import { findUses, readSources } from '../lib/usage.js';

const uses = (files, ...catalogs) => findUses(new Map(Object.entries(files)), catalogs);
const used = (text, key, { file = 'a.js', catalog = 'l/tr.json', ...rest } = {}) => uses({ [file]:text }, ...Object.values(rest)).use(key.split('/'), catalog) !== undefined;

test('finds keys written in the code', () => {
  assert.ok(used("t('cart/title')", 'cart/title'));
  assert.ok(used("i18n.t('shop:cart.title')", 'cart/title'));
  assert.ok(used('<p>{{ $t("save") }}</p>', 'save'));
  assert.ok(used('getString(R.string.app_name)', 'app_name', { file:'A.kt', catalog:'values-tr/strings.xml' }));
  assert.ok(used('AppLocalizations.of(context)!.helloWorld', 'helloWorld'));
  assert.ok(used("NSLocalizedString(@\"Save changes\", nil)", 'Save changes', { file:'a.m' }));
  assert.ok(used("__('It\\'s here')", "It's here", { file:'a.php' }));
  assert.ok(used("t('item', { count })", 'item_other'));
  assert.ok(used("const t = useTranslations('cart.list'); t('title')", 'cart/list/title'));
  assert.ok(used("t('.heading')", 'users/show/heading', { file:'a.erb', catalog:'tr.yml' }));
  assert.ok(used("I18n.t('labels')", 'labels/name', { file:'a.rb', catalog:'tr.yml' }));
  assert.ok(used('', 'common/save', { source:'{"x":"$t(common.save) now"}' }));
});
test('a word in the code is not yet a key', () => {
  assert.ok(!used('function save() {}', 'save'));
  assert.ok(!used("t('cart.titles')", 'cart/title'));
  assert.ok(!used("t('cart.title')", 'menu/title'));
});
test('keeps keys that the code builds', () => {
  assert.ok(used("t('error.' + code)", 'error/404'));
  assert.ok(!used("t('error.' + code)", 'warning/404'));
  assert.ok(used('t(`status.${name}.label`)', 'status/open/label'));
  assert.ok(!used('t(`status.${name}.label`)', 'status/open/hint'));
  assert.ok(used('t(`sound ${name}`)', 'sound bell'));
  assert.ok(used("__('messages.'.$code)", 'e1', { file:'a.php', catalog:'lang/tr/messages.php' }));
  assert.ok(used('t("roles.#{role}")', 'roles/admin', { file:'a.rb', catalog:'tr.yml' }));
  assert.ok(used("t(name + '.title')", 'cart/title'));
  assert.ok(used('', 'required', { catalog:'lang/tr/validation.php' }));
});
test('reports keys that the source lacks', () => {
  const source = '{"cart":{"title":"x","item_one":"a","item_other":"b"},"flat.key":"y"}';
  const node = readPair(source, source, {})[0];
  const missing = (text, file = 'a.js') => uses({ [file]:text }).undefinedKeys([['l/en.json', node]]).flatMap(r => r.issues.map(i => i.path[0] + ':' + i.line + ' ' + i.severity));
  assert.deepEqual(missing("t('cart.title')\nt('cart.titel')\nt('cart.item', { count })\nt('en:cart.title')\nt('flat.key')"), ['cart.titel:2 error']);
  assert.deepEqual(missing("t('cart.new', 'New')\n$t('cart.old', { defaultValue: 'Old' })"), ['cart.new:1 warning', 'cart.old:2 warning']);
  assert.deepEqual(missing("// t('cart.no')\nt('cart.' + x)\nt('other.lib')\nset('cart.no')\nt('cart')"), []);
  assert.deepEqual(missing("t('cart.no')", 'src/a.test.js'), []);
  assert.deepEqual(missing('<Trans i18nKey="cart.gone" />', 'a.jsx'), ['cart.gone:1 error']);
});

const root = fileURLToPath(new URL('..', import.meta.url));
function project(t, files) {
  const cwd = mkdtempSync(join(tmpdir(), 'dizelint-code-'));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  const put = (name, text) => { mkdirSync(join(cwd, name, '..'), { recursive:true }); writeFileSync(join(cwd, name), text); };
  for (const [name, text] of Object.entries(files)) put(name, text);
  return { put, path:name => join(cwd, name), read:name => readFileSync(join(cwd, name), 'utf8'), run:(tool, ...args) => spawnSync(process.execPath, [join(root, tool), ...args], { cwd, encoding:'utf8', env:{ ...process.env, GITHUB_WORKSPACE:'', GITHUB_STEP_SUMMARY:'' } }) };
}
const files = { 'l/en.json':'{"a":{"b":"x"}}', 'l/tr.json':'{"a":{"b":"y","used":"z","old":"w"}}', 'src/a.js':"t('a.used')\nt('a.b')\n", 'node_modules/p/i.js':"t('a.old')" };
test('--prune keeps what the code uses', t => {
  const p = project(t, files);
  const result = p.run('bin/dizelint.js', 'l', '--prune');
  assert.match(result.stderr, /kept 1 in l\/tr\.json that may be used: \/a\/used \(src\/a\.js\)/);
  assert.equal(p.read('l/tr.json'), '{"a":{"b":"y","used":"z"}}');
  assert.equal(p.run('bin/dizelint.js', 'l', '--prune', '--code', 'none').status, 0);
  assert.equal(p.read('l/tr.json'), '{"a":{"b":"y"}}');
});
test('--prune removes nothing when there is no code to look at', t => {
  const { 'src/a.js':_, 'node_modules/p/i.js':__, ...rest } = files, p = project(t, rest);
  const result = p.run('bin/dizelint.js', 'l', '--prune');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /No code found/);
  assert.equal(p.read('l/tr.json'), files['l/tr.json']);
  assert.equal(p.run('bin/dizelint.js', 'l', '--code', 'nowhere').status, 2);
});
test('cli and action report undefined keys', t => {
  const p = project(t, files);
  const result = p.run('bin/dizelint.js', 'l', '--code', 'src');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /src\/a\.js:1 {2}error {2}undefined \/a\.used/);
  p.put('b.json', p.run('bin/dizelint.js', 'l', '--code', 'src', '--format', 'json').stdout);
  assert.equal(p.run('bin/dizelint.js', 'l', '--code', 'src', '--baseline', 'b.json').status, 0);
  assert.equal(p.run('bin/dizelint.js', 'l').status, 0);
  p.put('dizelint.config.json', '{"folders":["l"],"code":["src"]}');
  assert.equal(p.run('bin/dizelint.js').status, 1);
  const action = p.run('review.cjs');
  assert.equal(action.status, 1, action.stderr);
  assert.match(action.stdout, /::error file=src\/a\.js,line=1,title=DizeLint::a\.used/);
  p.put('dizelint.config.json', '{"folders":["l"],"code":["src"],"only":["blank"]}');
  assert.equal(p.run('review.cjs').status, 0);
});
test('keys can come from a database or a server', t => {
  const p = project(t, { 'l/en.json':'{"a":"x"}', 'l/tr.json':'{"a":"y","error":{"card":"1","late":"2"},"role":{"admin":"3"},"plan":"4","old":{"x":"5"},"title":"6"}',
    'src/a.js':"t('a')", 'db/seed.sql':"INSERT INTO e VALUES ('error.card');", 'data.json':'{"title":"role"}', 'export.txt':'plan\n', 'dizelint.config.json':'{"folders":["l"],"keep":["role.*"]}' });
  p.put('report.json', p.run('bin/dizelint.js', '--format', 'json').stdout);
  const result = p.run('bin/dizelint.js', '--prune', '--code', '.', '--code', 'export.txt', '--keep', 'error.l*');
  assert.match(result.stderr, /kept 4 .*\/error\/card \(db\/seed\.sql\), \/error\/late \(the settings\), \/role\/admin \(the settings\), \/plan \(export\.txt\)/);
  assert.equal(p.read('l/tr.json'), '{"a":"y","error":{"card":"1","late":"2"},"role":{"admin":"3"},"plan":"4"}');
});
test('a group stays when the code builds its keys', t => {
  const p = project(t, { 'l/en.json':'{"a":"x"}', 'l/tr.json':'{"a":"y","role":{"admin":"1","user":"2"},"old":{"x":"3"}}', 'src/a.js':"t('role.' + name)" });
  p.run('bin/dizelint.js', 'l', '--prune');
  assert.equal(p.read('l/tr.json'), '{"a":"y","role":{"admin":"1","user":"2"}}');
});
test('--prune reads ignored and hidden code, and names large files', t => {
  const p = project(t, { 'l/en.json':'{"a":"x"}', 'l/tr.json':'{"a":"y","b":{"c":"1"},"d":{"e":"2"},"f":"3"}', 'old/a.js':"t('b.c')", '.storybook/a.js':"t('d.e')", 'big.js':'//' + 'x'.repeat(1_000_001) });
  const result = p.run('bin/dizelint.js', 'l', '--prune', '--ignore', 'old');
  assert.match(result.stderr, /over 1 MB: big\.js/);
  assert.equal(p.read('l/tr.json'), '{"a":"y","b":{"c":"1"},"d":{"e":"2"}}');
});
test('--prune also works with absolute paths', t => {
  const p = project(t, { 'l/en.json':'{"a":"x"}', 'l/tr.json':'{"a":"y","old.key":"z"}', 'src/a.js':"t('a')" });
  p.run('bin/dizelint.js', p.path('l'), '--prune');
  assert.equal(p.read('l/tr.json'), '{"a":"y"}');
});

const gaps = (texts, code, file = 'a.vue', name = 'l/en.json') => {
  const text = JSON.stringify(texts);
  return uses({ [file]:code }).unfilledTexts(readSources([name], () => text)).flatMap(r => r.issues.map(i => i.path[0] + ':' + i.line + ' ' + i.severity + ' ' + i.missing.join(' ')));
};
test('finds variables that the code does not hand over', () => {
  const texts = { hi:'Hi {name}, {n} new', a:{ b:'{cause}: {message}' }, here:'Click {here}', at:'{0} of {1}', icu:'{count, plural, one {# file} other {# files}} in {place}' };
  assert.deepEqual(gaps(texts, "x\nt('hi', { name })\nt('a.b', { message: f(')'), 'cause': `${x}` })"), ['hi:2 error {n}']);
  assert.deepEqual(gaps(texts, "{{ $t('hi') }}"), ['hi:1 warning {name} {n}']);
  assert.deepEqual(gaps(texts, "t('at', [a, b]) + t('at', [a])"), ['at:1 error {1}']);
  assert.deepEqual(gaps(texts, "t('icu', { count: 1 })", 'a.ts'), ['icu:1 error {place}']);
  assert.deepEqual(gaps(texts, 'intl.formatMessage({ id: "a.b" }, { cause })', 'a.tsx'), ['a.b:1 error {message}']);
  assert.deepEqual(gaps(texts, '<FormattedMessage id="a.b" values={{ cause: <b>x</b> }} />', 'a.tsx'), ['a.b:1 error {message}']);
  assert.deepEqual(gaps(texts, '<i18n-t tag="p" keypath="here">\n<a>x</a></i18n-t>'), ['here:1 error {here}']);
  assert.deepEqual(gaps(texts, '<i18n-t keypath="here"><template #here><a>x</a></template></i18n-t>'), []);
  assert.deepEqual(gaps(texts, '<i18n-t keypath="at"><a>x</a><b>y</b></i18n-t>'), []);
});
test('leaves out calls that cannot be judged', () => {
  const texts = { hi:'Hi {name}', two:'{{a}} {b}', three:'{{a}} x' };
  for (const code of ["t('hi', values)", "t('hi', { ...values })", "t('hi', { [key]: 1 })", "t('hi').replace('{name}', x)", "format(t('hi'), x)", "// t('hi')", "<!-- \nt('hi') -->",
    "t('hi', { values: { name } })", "t('hi', { values })", "t('hi' + x)", "at('hi')", "t('unknown')", "const p = '{name}'; t('hi')"]) assert.deepEqual(gaps(texts, code), [], code);
  assert.deepEqual(gaps(texts, "t('hi')", 'src/a.test.js'), []);
  assert.deepEqual(gaps({ two:'{{a}} {b}', three:'{{a}} x' }, "t('two', { a })", 'a.js'), []);
  assert.deepEqual(gaps({ a:'{{x}}, {{y}}' }, "t('a', { x })", 'a.js'), ['a:1 error {{y}}']);
});
test('broken code does not take long', () => {
  for (const part of ['<Trans ', "t('a', {", 'formatMessage({', '<!--', '<i18n-t keypath="a">', "t('a', `${", "t('a', '"]) {
    const start = performance.now();
    gaps({ a:'{x}' }, part.repeat(5000));
    assert.ok(performance.now() - start < 5000, part);
  }
});
test('cli and action report unfilled variables', t => {
  const p = project(t, { 'l/en.json':'{"a":"{x} {y}"}', 'l/tr.json':'{"a":"{y} {x}"}', 'src/a.js':"t('a', { x })\n" });
  const result = p.run('bin/dizelint.js', 'l', '--code', 'src');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /src\/a\.js:1 {2}error {2}unfilled \/a — the text needs \{y\}, but the code gives only x/);
  p.put('dizelint.config.json', '{"folders":["l"],"code":["src"],"only":["unfilled"]}');
  const action = p.run('review.cjs');
  assert.equal(action.status, 1, action.stderr);
  assert.match(action.stdout, /::error file=src\/a\.js,line=1,title=DizeLint::a — the text needs \{y\}/);
  p.put('dizelint.config.json', '{"folders":["l"],"code":["src"],"only":["undefined"]}');
  assert.equal(p.run('review.cjs').status, 0);
  p.put('dizelint.config.json', '{"folders":["l"],"code":["src"]}');
  p.put('b.json', p.run('bin/dizelint.js', '--format', 'json').stdout);
  assert.equal(p.run('bin/dizelint.js', '--baseline', 'b.json').status, 0);
});
