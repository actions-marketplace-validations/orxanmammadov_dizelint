import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { renameIn } from '../lib/rename.js';

const cli = resolve('bin/dizelint.js');
const inFile = (format, text, from, to) => renameIn(text, { format, syntax: 'auto', locale: 'en', sourceLocale: 'en' }, from, to);
function project(files, use) {
  const folder = mkdtempSync(join(tmpdir(), 'dizelint-'));
  try {
    for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), text); }
    use((...args) => spawnSync(process.execPath, [cli, 'rename', ...args], { cwd: folder, encoding: 'utf8' }), path => readFileSync(join(folder, path), 'utf8'));
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

test('changes only the key in every format', () => {
  assert.equal(inFile('json', '\uFEFF{\r\n  "cart": { "title": "title" }\r\n}', ['cart', 'title'], ['cart', 'head']), '\uFEFF{\r\n  "cart": { "head": "title" }\r\n}');
  assert.equal(inFile('arb', '{\n  "title": "T",\n  "@title": { "description": "title" }\n}', ['title'], ['head']), '{\n  "head": "T",\n  "@head": { "description": "title" }\n}');
  assert.equal(inFile('yaml', 'en:\n  # Note\n  cart:\n    title: Cart\n', ['cart'], ['basket']), 'en:\n  # Note\n  basket:\n    title: Cart\n');
  assert.equal(inFile('js', "export default {\n  cart: { title: 'Cart' },\n}", ['cart', 'title'], ['cart', 'the-title']), "export default {\n  cart: { 'the-title': 'Cart' },\n}");
  assert.equal(inFile('php', "<?php return ['cart' => ['title' => 'Cart']];", ['cart', 'title'], ['cart', 'head']), "<?php return ['cart' => ['head' => 'Cart']];");
  assert.equal(inFile('xml', '<resources>\n  <string name="title">title</string>\n</resources>', ['title'], ['head']), '<resources>\n  <string name="head">title</string>\n</resources>');
  assert.equal(inFile('strings', '/* title */\n"title" = "title";\n', ['title'], ['head']), '/* title */\n"head" = "title";\n');
  assert.equal(inFile('properties', 'cart.title = Cart\n', ['cart.title'], ['cart.head']), 'cart.head = Cart\n');
  assert.equal(inFile('resx', '<root>\n  <data name="title" xml:space="preserve"><value>T</value></data>\n</root>', ['title'], ['head']), '<root>\n  <data name="head" xml:space="preserve"><value>T</value></data>\n</root>');
});
test('takes plural forms along and moves to another group', () => {
  assert.equal(inFile('json', '{"n_one":"1","n_few":"2","n_other":"3","n_x":"4"}', ['n'], ['m']), '{"m_one":"1","m_few":"2","m_other":"3","n_x":"4"}');
  assert.deepEqual(JSON.parse(inFile('json', '{\n  "a": {\n    "b": "B"\n  },\n  "c": {\n    "d": "D"\n  }\n}', ['a', 'b'], ['c', 'e'])), { c: { d: 'D', e: 'B' } });
  assert.equal(inFile('yaml', 'a:\n  b: B\n  x: X\nc:\n  d: D\n', ['a', 'b'], ['c', 'e']), "a:\n  x: X\nc:\n  d: D\n  e: 'B'\n");
  assert.equal(inFile('json', '{"a":"A"}', ['z'], ['y']), null);
  assert.throws(() => inFile('json', '{"a":"A","b":"B"}', ['a'], ['b']), /there already/);
});
test('renames in every language and in the code', () => project({
  'locales/en.json': '{\n  "cart": {\n    "title": "Cart",\n    "empty": "Empty"\n  },\n  "save": "Save"\n}\n', 'locales/tr.json': '{\n  "cart": {\n    "title": "Sepet"\n  }\n}\n', 'locales/de.json': '{\n  "save": "Sichern"\n}\n',
  'src/a.js': "t('cart.title')\nconst menu = { label: 'cart.title' };\nt(`cart.${part}`);\nconst title = cart.title;\nt('cart.titles');\n",
  'src/b.jsx': "const t = useTranslations('cart');\nt('title');\n"
}, (run, get) => {
  const { stdout, status } = run('cart.title', 'cart.heading');
  assert.equal(status, 0);
  assert.match(stdout, /^cart\.title is cart\.heading now, in 2 language files and 2 places in the code\.\n {2}src\/a\.js:1\n/);
  assert.match(stdout, /not in a call that translates.*\n {2}src\/a\.js:2\n\nNot changed.*\n {2}src\/a\.js:4\n {2}src\/b\.jsx:2\n$/s);
  assert.equal(get('locales/tr.json'), '{\n  "cart": {\n    "heading": "Sepet"\n  }\n}\n');
  assert.equal(get('src/a.js'), "t('cart.heading')\nconst menu = { label: 'cart.heading' };\nt(`cart.${part}`);\nconst title = cart.title;\nt('cart.titles');\n");
  // A whole group, and what built keys leave open.
  const group = run('cart', 'basket').stdout;
  assert.match(group, /Not changed[\s\S]*src\/a\.js:3/);
  assert.match(get('src/a.js'), /^t\('basket\.heading'\)/);
  assert.match(run('nothing', 'x').stderr, /No text has the key nothing/);
  const before = get('locales/en.json');
  assert.match(run('save', 'basket').stderr, /there already\. Nothing was changed/);
  assert.equal(get('locales/en.json'), before);
}));
test('knows names of files and members', () => {
  project({ 'lang/en/cart.php': "<?php return ['title' => 'Cart'];", 'lang/tr/cart.php': "<?php return ['title' => 'Sepet'];", 'lang/en/shop.php': "<?php return ['title' => 'Shop'];", 'lang/tr/shop.php': "<?php return ['title' => 'Mağaza'];",
    'app/a.blade.php': "{{ __('cart.title') }} {{ __('shop.title') }} <input name='title'>" }, (run, get) => {
    assert.match(run('title', 'head').stderr, /cart\.php and .*shop\.php\. Name one of them, as in "cart\.title"/);
    assert.match(run('cart.title', 'shop.head').stderr, /has to start with cart\./);
    assert.equal(run('cart.title', 'cart.head').status, 0);
    assert.equal(get('app/a.blade.php'), "{{ __('cart.head') }} {{ __('shop.title') }} <input name='title'>");
    assert.match(get('lang/tr/cart.php') + get('lang/tr/shop.php'), /'head' => 'Sepet'.*'title' => 'Mağaza'/);
  });
  project({ 'a/res/values/strings.xml': '<resources><string name="t">T</string></resources>', 'a/res/values-tr/strings.xml': '<resources><string name="t">B</string></resources>', 'b/res/values/strings.xml': '<resources><string name="t">T</string></resources>', 'b/res/values-tr/strings.xml': '<resources><string name="t">B</string></resources>' }, (run, get) => {
    assert.match(run('t', 'u').stderr, /"dizelint rename t u a\/res"/);
    assert.equal(run('t', 'u', 'a/res').status, 0);
    assert.match(get('a/res/values-tr/strings.xml') + get('b/res/values/strings.xml'), /name="u">B.*name="t">T/);
  });
  project({ 'app/src/main/res/values/strings.xml': '<resources><string name="title">T</string></resources>', 'app/src/main/res/values-tr/strings.xml': '<resources><string name="title">B</string></resources>',
    'app/src/main/A.kt': 'getString(R.string.title); R.string.title_two; val title = "title"', 'app/src/main/res/layout/a.xml': '<TextView android:text="@string/title" android:id="@+id/title" />' }, (run, get) => {
    assert.equal(run('title', 'head').status, 0);
    assert.equal(get('app/src/main/A.kt'), 'getString(R.string.head); R.string.title_two; val title = "title"');
    assert.equal(get('app/src/main/res/layout/a.xml'), '<TextView android:text="@string/head" android:id="@+id/title" />');
  });
});
