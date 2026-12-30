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
test('changes JavaFX files', () => project({
  'strings.properties': 'cart.title = Cart\ncart.titles = Carts\n', 'strings_tr.properties': 'cart.title = Sepet\ncart.titles = Sepetler\n', 'main.fxml': '<Label text="%cart.title"/><Label text="%cart.titles"/>\n',
}, (run, read) => {
  run('cart.title', 'cart.head');
  assert.equal(read('main.fxml'), '<Label text="%cart.head"/><Label text="%cart.titles"/>\n');
  assert.match(read('strings_tr.properties'), /cart\.head = Sepet/);
}));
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
  assert.match(group, /Changed too[\s\S]*src\/a\.js:3\n/);
  assert.match(get('src/a.js'), /t\(`basket\.\$\{part\}`\);/);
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
    assert.match(run('cart.title', 'shop.title').stderr, /there already/);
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
test('moves a text to another file', () => {
  project({ 'locales/en/cart.json': '{\n  "title": "Cart",\n  "n_one": "1",\n  "n_other": "2"\n}\n', 'locales/en/shop.json': '{\n  "a": "A",\n  "group": {\n    "b": "B"\n  }\n}\n',
    'locales/tr/cart.json': '{\n  "title": "Sepet"\n}\n', 'locales/tr/shop.json': '{\n  "a": "A1"\n}\n', 'locales/de/cart.json': '{\n  "title": "Korb",\n  "n_other": "2d"\n}\n',
    'src/a.js': "t('cart:title');\nt('title');\nt('cart:n', { count });\n" }, (run, get) => {
    const { stdout, stderr } = run('cart:title', 'shop:group.heading');
    assert.equal(stderr, '');
    assert.match(stdout, /now, in 6 language files and 1 place in the code\.\n {2}src\/a\.js:1\n\nNot changed.*\n {2}src\/a\.js:2\n/);
    assert.deepEqual(JSON.parse(get('locales/en/shop.json')), { a: 'A', group: { b: 'B', heading: 'Cart' } });
    assert.equal(get('locales/en/cart.json'), '{\n  "n_one": "1",\n  "n_other": "2"\n}\n');
    assert.deepEqual([JSON.parse(get('locales/tr/cart.json')), JSON.parse(get('locales/tr/shop.json')), JSON.parse(get('locales/de/shop.json'))], [{}, { a: 'A1', group: { heading: 'Sepet' } }, { group: { heading: 'Korb' } }]);
    assert.equal(run('cart.n', 'shop.count').status, 0);
    assert.deepEqual(JSON.parse(get('locales/de/shop.json')).count_other, '2d');
    assert.match(get('src/a.js'), /t\('shop:group\.heading'\);\nt\('title'\);\nt\('shop:count'/);
    assert.match(run('shop.a', 'news.a').stderr, /name of another file in locales\/en/);
  });
  project({ 'l/en/a.json': '{"x.y":"X","x.z":"Z"}', 'l/de/a.json': '{"x.y":"Xd"}', 'l/en/b.json': '{"p.q":"P"}', 'l/de/b.json': '{"p.q":"Pd"}', 'a.js': '' }, (run, get) => {
    assert.equal(run('a:x.y', 'b:x.w').status, 0);
    assert.deepEqual([JSON.parse(get('l/de/a.json')), JSON.parse(get('l/de/b.json'))], [{}, { 'p.q': 'Pd', 'x.w': 'Xd' }]);
  });
  project({ 'lang/en/cart.php': "<?php\n\nreturn [\n    'title' => 'Cart',\n    'x' => 'X',\n];\n", 'lang/tr/cart.php': "<?php\n\nreturn [\n    'title' => 'Sepet',\n];\n", 'lang/en/shop.php': "<?php\n\nreturn [\n    'a' => 'A',\n];\n", 'lang/tr/shop.php': "<?php\n\nreturn [\n    'a' => 'A1',\n];\n",
    'app/a.blade.php': "{{ __('cart.title') }}" }, (run, get) => {
    assert.equal(run('cart.title', 'shop.title').status, 0);
    assert.equal(get('lang/tr/shop.php'), "<?php\n\nreturn [\n    'a' => 'A1',\n    'title' => 'Sepet',\n];\n");
    assert.equal(get('lang/tr/cart.php'), "<?php\n\nreturn [\n];\n");
    assert.equal(get('app/a.blade.php'), "{{ __('shop.title') }}");
  });
});
test('knows the files of Apple', () => {
  const unit = value => ({ stringUnit: { state: 'translated', value } });
  const catalog = JSON.stringify({ sourceLanguage: 'en', strings: { 'cart.title': { localizations: { en: unit('Cart'), tr: unit('Sepet') } }, 'Save': { localizations: { tr: unit('Kaydet') } }, 'cart.other': { localizations: { en: unit('O') } } }, version: '1.0' }, null, 2);
  project({ 'App/Localizable.xcstrings': catalog, 'App/A.swift': 'Text("cart.title")\nlet key = "cart.title"\nText("Save")\n', 'App/B.m': 'NSLocalizedString(@"cart.title", nil);\n' }, (run, get) => {
    const { stdout } = run('cart.title', 'basket.title');
    assert.match(stdout, /in 1 language file and 3 places[\s\S]*A\.swift:1\n {2}App\/B\.m:1\n\nChanged too[\s\S]*A\.swift:2\n$/);
    assert.equal(get('App/Localizable.xcstrings'), catalog.replace('"cart.title"', '"basket.title"'));
    assert.match(run('Save', 'action.save').stderr, /key is the original text itself.*Nothing was changed/);
    assert.match(run('basket.title', 'cart.other').stderr, /there already/);
  });
  const dict = other => '<?xml version="1.0"?>\n<plist version="1.0">\n<dict>\n\t<key>items</key>\n\t<dict>\n\t\t<key>NSStringLocalizedFormatKey</key>\n\t\t<string>%#@items@</string>\n\t\t<key>items</key>\n\t\t<dict>\n\t\t\t<key>NSStringFormatSpecTypeKey</key>\n\t\t\t<string>NSStringPluralRuleType</string>\n\t\t\t<key>NSStringFormatValueTypeKey</key>\n\t\t\t<string>d</string>\n\t\t\t<key>other</key>\n\t\t\t<string>' + other + '</string>\n\t\t</dict>\n\t</dict>\n</dict>\n</plist>\n';
  project({ 'en.lproj/L.stringsdict': dict('%d items'), 'tr.lproj/L.stringsdict': dict('%d öğe'), 'en.lproj/L.strings': '"items" = "%d items";\n"b" = "B";\n', 'tr.lproj/L.strings': '"items" = "%d öğe";\n', 'A.swift': 'String(localized: "items")\n' }, (run, get) => {
    assert.match(run('items', 'b').stderr, /there already/);
    assert.match(run('items', 'things').stdout, /in 4 language files and 1 place/);
    assert.equal(get('tr.lproj/L.stringsdict'), dict('%d öğe').replace('\t<key>items</key>', '\t<key>things</key>'));
    assert.equal(get('tr.lproj/L.strings'), '"things" = "%d öğe";\n');
  });
});
test('follows a group and built keys', () => project({
  'l/en.json': '{"memo":{"less":"Less","more":"More","view":{"list":"List"}},"set":{"member":{"label":"M"}},"other":"O"}', 'l/de.json': '{"memo":{"less":"Weniger"}}', 'c.ts': "import en from './l/en.json';\nen.memo.less; item.memo;\n", 'b.tsx': "const t = useTranslations('memo');\n",
  'a.js': "t(open ? 'memo.less' : 'memo.more');\nt(`memo.view.${kind}`);\nt('memo.' + name);\nconst file = 'memo.txt', kind = 'memo';\nt(`set.${part}.label`);\nt(`memo.vi${rest}`);\n"
}, (run, get) => {
  assert.match(run('other', 'last').stdout, /does not name this key/);
  assert.match(run('memo', 'note.text').stdout, /and 6 places[\s\S]*b\.tsx:1\n[\s\S]*a\.js:1\n[\s\S]*a\.js:2\n {2}a\.js:3\n[\s\S]*Not changed[\s\S]*c\.ts:2\n$/);
  assert.equal(get('a.js'), "t(open ? 'note.text.less' : 'note.text.more');\nt(`note.text.view.${kind}`);\nt('note.text.' + name);\nconst file = 'memo.txt', kind = 'memo';\nt(`set.${part}.label`);\nt(`note.text.vi${rest}`);\n");
  assert.match(run('set.member.label', 'set.member.name').stdout, /Not changed[\s\S]*a\.js:5\n$/);
}));
test('lists keys between other words', () => project({
  'l/en.json': '{"memo":{"less":"Less","name":"Name"}}', 'l/de.json': '{"memo":{"less":"Weniger"}}',
  'a.test.js': "t('memo.less');\nfind('Set to memo.less');\nfind(/^memo\\.less$/);\nconst memo = {}; memo.name;\nfind(`${memo.name} x`);\nopen('memo.txt now');\nfind('memo.less:2');\nfind('a: memo.${}');\n",
  'b.js': "import de from './l/de.json';\nde.memo.less;\nfind(/^memo\\.less$/);\n"
}, run => {
  assert.match(run('memo', 'note').stdout, /and 1 place in[\s\S]*Not changed.*\n {2}a\.test\.js:2\n {2}a\.test\.js:3\n {2}a\.test\.js:7\n {2}a\.test\.js:8\n {2}b\.js:2\n {2}b\.js:3\n$/);
}));
const cart = { 'l/en/cart.json': '{"title":"Cart","price":"P","n":{"a":"A","b":"B"}}', 'l/de/cart.json': '{"title":"Korb"}', 'l/en/shop.json': '{"title":"Shop"}', 'l/de/shop.json': '{"title":"Laden"}' };
const from = "import { useTranslation } from 'react-i18next';\n";
test('follows useTranslation to the right file', () => {
  const files = { ...cart,
    'a.tsx': from + "function A() { const { t } = useTranslation('cart');\nreturn t('title') + t('price') + t(open ? 'title' : 'price'); }\nfunction B() { const { t, i18n } = useTranslation(['cart', 'x'], { useSuspense: false });\nreturn t('title'); }\nfunction C() { const { t } = useTranslation('cart'); return t('price'); }\n",
    'b.tsx': from + "const { t: tCart } = useTranslation('cart');\nconst { t } = useTranslation('shop');\ntCart('title'); t('title');\ntCart('title', { ns: 'x' });\n",
    'g.tsx': from + "const { t } = useTranslation(['shop', 'cart']);\nt('cart:title');\n", 'h.tsx': from + "const { t } = useTranslation(['x', 'cart']);\nt('cart:title');\nt('title');\n",
    'c.tsx': from + "const { t } = useTranslation('cart');\nconst columns = (t: TFunction) => [t('title')];\n",
    'd.tsx': from + "const { t } = useTranslation('shop');\nt('title');\n",
    'e.tsx': "import { serverSideTranslations } from 'next-i18next/serverSideTranslations';\nserverSideTranslations(locale, ['cart']);\n" + from + "const { t } = useTranslation('cart');\nt(`n.${x}`);\n",
    'f.tsx': "import useTranslation from 'next-translate/useTranslation';\nconst { t } = useTranslation('cart');\nt('title');\n" };
  project(files, (run, get) => {
    const { stdout, stderr } = run('cart:title', 'shop:heading');
    assert.equal(stderr, '');
    assert.equal(get('a.tsx'), from + "function A() { const { t } = useTranslation(['cart', 'shop']);\nreturn t('shop:heading') + t('price') + t(open ? 'shop:heading' : 'price'); }\nfunction B() { const { t, i18n } = useTranslation(['cart', 'x', 'shop'], { useSuspense: false });\nreturn t('shop:heading'); }\nfunction C() { const { t } = useTranslation('cart'); return t('price'); }\n");
    assert.equal(get('b.tsx'), from + "const { t: tCart } = useTranslation(['cart', 'shop']);\nconst { t } = useTranslation('shop');\ntCart('shop:heading'); t('title');\ntCart('title', { ns: 'x' });\n");
    assert.equal(get('g.tsx'), files['g.tsx'].replace('cart:title', 'shop:heading'));
    assert.equal(get('h.tsx'), from + "const { t } = useTranslation(['x', 'cart', 'shop']);\nt('shop:heading');\nt('title');\n");
    for (const name of ['c.tsx', 'd.tsx', 'e.tsx', 'f.tsx']) assert.equal(get(name), files[name]);
    // Another file is named in b.tsx.
    assert.doesNotMatch(stdout, /b\.tsx:5/);
    assert.match(stdout, /Not changed[\s\S]*c\.tsx:3\n[\s\S]*e\.tsx:2\n/);
  });
  project(files, (run, get) => {
    assert.equal(run('cart:title', 'cart:heading').status, 0);
    assert.match(get('a.tsx'), /useTranslation\('cart'\);\nreturn t\('heading'\)/);
    assert.match(get('b.tsx'), /tCart\('heading'\); t\('title'\);/);
    assert.equal(run('cart:n', 'shop:m').status, 0);
    assert.match(get('e.tsx'), /useTranslation\(\['cart', 'shop'\]\);\nt\(`shop:m\.\$/);
  });
  project({ ...files, 'i18n.js': "i18n.init({ nsSeparator: false });" }, (run, get) => {
    assert.match(run('cart:title', 'shop:heading').stdout, /Not changed[\s\S]*a\.tsx:3/);
    assert.equal(get('a.tsx'), files['a.tsx']);
  });
});
test('knows .po and .xliff files with keys', () => {
  const po = (a, b) => 'msgid ""\nmsgstr "Language: x\\n"\n\n#: a.php:1\nmsgid "cart.title"\nmsgstr "' + a + '"\n\nmsgid "cart.price"\nmsgstr "' + b + '"\n';
  for (const original of [true, false]) project({ ...(original && { 'l/en/LC_MESSAGES/m.po': po('Cart', 'Price') }), 'l/de/LC_MESSAGES/m.po': po('Korb', 'Preis'), 'l/fr/LC_MESSAGES/m.po': po('Panier', 'Prix'), 'a.php': "<?php echo _('cart.title'), __('cart.title');" }, (run, get) => {
    const { stdout, stderr } = run('cart.title', 'cart.head');
    assert.equal(stderr, '');
    assert.match(stdout, original ? /in 3 language files and 2 places/ : /in 2 language files and 2 places/);
    assert.equal(get('l/fr/LC_MESSAGES/m.po'), po('Panier', 'Prix').replace('"cart.title"', '"cart.head"'));
    assert.match(run('cart.head', 'cart.price').stderr, /there already/);
  });
  project({ 'l/de.po': 'msgid "Save all"\nmsgstr "Alles speichern"\n\nmsgid "Close"\nmsgstr "Schließen"\n', 'a.py': '' }, run => assert.match(run('Close', 'action.close').stderr, /original texts in place of keys/));
  const xlf = (to, unit) => '<xliff version="1.2"><file source-language="en" target-language="' + to + '" original="a"><body>\n' + unit + '\n</body></file></xliff>\n';
  project({ 'messages.de.xlf': xlf('de', '<trans-unit id="cart.title" datatype="html"><source>Cart</source><target>Korb</target></trans-unit>'), 'a.html': '<h1 i18n="Head@@cart.title">Cart</h1>\n<b i18n="@@cart.title.x">X</b>\n' }, (run, get) => {
    assert.match(run('cart.title', 'cart.head').stdout, /1 language file and 1 place/);
    assert.match(get('messages.de.xlf'), /id="cart\.head" datatype="html"><source>Cart</);
    assert.equal(get('a.html'), '<h1 i18n="Head@@cart.head">Cart</h1>\n<b i18n="@@cart.title.x">X</b>\n');
  });
  project({ 'translations/messages.de.xlf': xlf('de', '<trans-unit id="x1" resname="cart.title"><source>cart.title</source><target>Korb</target></trans-unit>'), 'a.html.twig': "{{ 'cart.title'|trans }}" }, (run, get) => {
    assert.equal(run('cart.title', 'cart.head').stderr, '');
    assert.match(get('translations/messages.de.xlf'), /id="x1" resname="cart\.head"><source>cart\.head</);
    assert.equal(get('a.html.twig'), "{{ 'cart.head'|trans }}");
  });
});
test('follows useTranslations of next-intl', () => {
  const head = "import { useTranslations } from 'next-intl';\n", texts = '{"cart":{"title":"A","sub":"S"},"shop":{"x":"X","cart":{"title":"B"}}}';
  const files = { 'l/en.json': texts, 'l/de.json': texts,
    'a.tsx': head + "function A() { // don't {\n  const t = useTranslations('cart');\n  return <p>It's {t('title')} {t.rich('title', { b: x => <b>{x}</b> })} {t('sub')}</p>;\n}\nfunction B() { const t = useTranslations('shop'); return t('title') + t('cart.title'); }\nfunction C() { const t = useTranslations(); return t('cart.title'); }\n",
    'b.tsx': "import { getTranslations } from 'next-intl/server';\nasync function B() {\n  const t = await getTranslations({ locale, namespace: 'cart' });\n  return t('title');\n}\n",
    'c.tsx': "const C = ({ t }: { t: X }) => { return t('title'); };\n",
    'd.tsx': head + "function D() { const t = useTranslations('cart'); const rows = [{ k: 'title' }];\nreturn rows.map(row => t(row.k)); }\n",
    'e.tsx': head + "function E() {\n  const t = useTranslations('cart');\n  return t(open ? 'title' : 'sub');\n}\n" };
  project(files, (run, get) => {
    const { stdout, stderr } = run('cart.title', 'shop.heading');
    assert.equal(stderr, '');
    assert.equal(get('a.tsx'), files['a.tsx'].replace("useTranslations('cart');", "useTranslations('cart');\n  const tShop = useTranslations('shop');").replace("{t('title')} {t.rich('title'", "{tShop('heading')} {tShop.rich('heading'").replace("return t('cart.title')", "return t('shop.heading')"));
    assert.equal(get('b.tsx'), files['b.tsx'].replace("'cart'", "'shop'").replace("'title'", "'heading'"));
    for (const name of ['c.tsx', 'd.tsx', 'e.tsx']) assert.equal(get(name), files[name]);
    assert.match(stdout, /Not changed.*\n {2}c\.tsx:1\n {2}d\.tsx:2\n {2}e\.tsx:4\n$/);
  });
  project(files, (run, get) => {
    run('cart.title', 'cart.head.main');
    assert.equal(get('a.tsx'), files['a.tsx'].replaceAll("t('title')} {t.rich('title'", "t('head.main')} {t.rich('head.main'").replace("return t('cart.title')", "return t('cart.head.main')"));
    assert.match(get('e.tsx'), /t\(open \? 'head\.main' : 'sub'\)/);
    run('cart', 'basket');
    assert.match(get('e.tsx'), /useTranslations\('basket'\);\n {2}return t\(open \? 'head\.main'/);
    assert.match(get('b.tsx'), /namespace: 'basket' \}\);\n {2}return t\('head\.main'\)/);
  });
  // A file for each group.
  project({ 'l/en/cart.json': '{"title":"A"}', 'l/de/cart.json': '{"title":"B"}', 'a.tsx': head + "const t = useTranslations('cart');\nt('title');\n" }, (run, get) => {
    assert.equal(run('cart.title', 'cart.head').stderr, '');
    assert.equal(get('a.tsx'), head + "const t = useTranslations('cart');\nt('head');\n");
  });
});
test('follows a function that a component gets from others', () => {
  const head = "import { useTranslations } from 'next-intl';\n", texts = '{"cart":{"title":"A"},"shop":{"x":"X"}}';
  const files = { 'l/en.json': texts, 'l/de.json': texts,
    'page.tsx': head + "import { Head } from './c/head';\nimport Any from './c/def';\nimport { columns } from './c/columns';\nimport { nav } from './c/nav';\nfunction Page() { const t = useTranslations('cart');\nconst all = columns(1, t);\nreturn <><Head a={() => 1} t={t} /><Any t={t}>x</Any>{nav.map(one => t(one.label))}</>; }\nfunction Two() { const t = useTranslations('shop'); return <Mixed t={t} />; }\nfunction Three() { const t = useTranslations('cart'); return <Mixed t={t} />; }\nfunction Mixed({ t }) { return t('title'); }\nfunction Four() { const t = useTranslations('shop'); return <Shop t={t} />; }\nfunction Shop({ t }) { return t('title'); }\n",
    'c/head.tsx': "export const Head = memo(({ a, t }: { a: () => number; t: T }) => { return <b>{t('title')}<Deep t={t} /></b>; });\nfunction Deep({ t }: { t: T }) { return t('title'); }\n",
    'c/def.tsx': "export default function Own({ t }: P) { return t('title'); }\n", 'c/columns.tsx': "export const columns = (n: number, t: T): Column<X>[] => [\n  { header: () => t('title') },\n];\n",
    'c/nav.ts': "export const nav = [{ label: 'title' }];\n", 'c/lost.tsx': "export const Lost = ({ t }) => { return t('title'); };\n", 'z.ts': "const x = { label: 'title' };\n", 'c/columns.test.tsx': "columns(1, key => key);\n" };
  project(files, (run, get) => {
    const { stdout, stderr } = run('cart.title', 'cart.head');
    assert.equal(stderr, '');
    for (const name of ['c/head.tsx', 'c/def.tsx', 'c/columns.tsx']) assert.equal(get(name), files[name].replaceAll("'title'", "'head'"));
    for (const name of ['page.tsx', 'c/nav.ts', 'c/lost.tsx', 'z.ts']) assert.equal(get(name), files[name]);
    assert.match(stdout, /Not changed.*\n {2}c\/lost\.tsx:1\n {2}c\/nav\.ts:1\n {2}page\.tsx:11\n$/);
  });
  // The other group is not there, so a person has to give it.
  project(files, (run, get) => {
    assert.match(run('cart.title', 'shop.head').stdout, /Not changed[\s\S]*c\/def\.tsx:1\n/);
    assert.equal(get('c/def.tsx'), files['c/def.tsx']);
  });
  // The folders are groups too.
  project({ 'm/en/set/my-list.json': '{"title":"A"}', 'm/de/set/my-list.json': '{"title":"B"}', 'a.tsx': head + "const t = useTranslations('set.myList');\nt('title');\n" }, (run, get) => {
    assert.equal(run('set.my-list.title', 'set.my-list.head').stderr, '');
    assert.match(get('a.tsx'), /t\('head'\)/);
  });
});
test('follows t of i18next to other components', () => {
  const files = { ...cart,
    'page.tsx': from + "import { Head } from './head';\nimport { columns } from './columns';\nfunction Page() { const { t } = useTranslation('cart');\nconst all = columns(t);\nreturn <Head t={t} />; }\nfunction Two() { const { t } = useTranslation(['shop', 'cart']);\nreturn t('title') + t('title', { ns: 'cart' }) + t('title', { count: 1, ns: 'x' }); }\n",
    'head.tsx': "export const Head = ({ t }: { t: TFunction }) => { return t('title'); };\n", 'columns.ts': "export const columns = (t: any) => [t('title'), t(`n.${x}`)];\n",
    'typed.ts': "import type { TFunction } from 'i18next';\nexport const a = (t: TFunction<'cart'>) => { return t('title'); };\nexport const b = (t: TFunction<'shop'>) => { return t('title'); };\nexport const c = (t: TFunction) => { return t('title'); };\n" };
  project(files, (run, get) => {
    const { stdout, stderr } = run('cart:title', 'cart:heading');
    assert.equal(stderr, '');
    assert.equal(get('page.tsx'), files['page.tsx'].replace("t('title', { ns: 'cart' })", "t('heading', { ns: 'cart' })"));
    assert.equal(get('head.tsx'), files['head.tsx'].replace("'title'", "'heading'"));
    assert.equal(get('columns.ts'), files['columns.ts'].replace("'title'", "'heading'"));
    assert.equal(get('typed.ts'), files['typed.ts'].replace("'title'", "'heading'"));
    assert.match(stdout, /Not changed.*\n {2}typed\.ts:4\n$/);
  });
  project(files, (run, get) => {
    assert.match(run('cart:title', 'shop:heading').stdout, /Not changed.*\n {2}columns\.ts:1\n {2}head\.tsx:1\n {2}page\.tsx:8\n {2}typed\.ts:2\n {2}typed\.ts:4\n$/);
    for (const name of ['page.tsx', 'head.tsx', 'columns.ts', 'typed.ts']) assert.equal(get(name), files[name]);
  });
});
