import test from 'node:test';
import { findUses } from '../lib/usage.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { check, CatalogError, readPair } from '../lib/check.js';
import { decode, encode } from '../lib/encoding.js';
import { fixAll } from '../lib/fix.js';
import { ownPairs } from '../lib/originals.js';
import { hasOriginals, languagesIn, pairCatalogs } from '../lib/pairs.js';
import { pluralRule } from '../lib/po.js';
import { write } from '../lib/write.js';

const cli = resolve('bin/dizelint.js');
const own = (text, format, locale = 'tr') => check(text, text, { format, locale, sourceLocale: 'en' }).issues;
const brief = issues => issues.map(({ code, path, line, missing, unexpected }) => [code, path.join('/'), line, ...(missing ? [missing.join(' '), unexpected.join(' ')] : [])]);
const head = (rule = 'nplurals=2; plural=(n != 1);') => 'msgid ""\nmsgstr ""\n"Language: tr\\n"\n"Plural-Forms: ' + rule + '\\n"\n\n';

test('.po files are compared with their own originals', () => {
  const text = '# Head\n' + head() + `#: a.py:1
#, python-format
msgid "Hello %(name)s"
msgstr "Merhaba %(ad)s"

#, fuzzy, python-format
#| msgid "Old"
msgid "New %s"
msgstr "Eski"

msgid ""
"Two "
"parts {0}"
msgstr ""
"İki "
"parça {0}"

msgctxt "verb"
msgid "Open"
msgstr "Aç"
msgid "Open"
msgstr ""

msgid "Line\\n"
msgstr "Satır"

#~ msgid "Gone %s"
#~ msgstr "Gitti"
`;
  assert.deepEqual(brief(own(text, 'po')), [['placeholder', 'Hello %(name)s', 9, '%(name)s', '%(ad)s'], ['missing', 'New %s', 14], ['missing', 'Open', 27], ['placeholder', 'Line\n', 30, '\\n', '']]);
  assert.equal(own(text, 'po')[1].fuzzy, true);
  assert.match(fixAll(text, text, { format: 'po', locale: 'tr' }).text, /Merhaba %\(name\)s/);
});
test('.po plural forms follow the rule of the file', () => {
  const forms = (rule, locale, ...texts) => brief(own(head(rule) + 'msgid "One file"\nmsgid_plural "%d files"\n' + texts.map((text, i) => 'msgstr[' + i + '] "' + text + '"\n').join(''), 'po', locale));
  assert.deepEqual(forms(undefined, 'de', 'Eine Datei', '%d Dateien'), []);
  assert.deepEqual(forms(undefined, 'de', '%d Datei', 'Dateien').map(([code, path]) => [code, path]), [['placeholder', 'One file/msgstr[1]']]);
  assert.deepEqual(forms('nplurals=1; plural=0;', 'ja', '%d件'), []);
  // The Russian form of 1 is the form of 21 too, so it needs the number.
  const russian = 'nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2);';
  assert.deepEqual(forms(russian, 'ru', 'Один файл', '%d файла', '%d файлов').map(([code, path]) => [code, path]), [['placeholder', 'One file/msgstr[0]']]);
  assert.deepEqual(forms(russian, 'ru', '%d файл', '%d файла').map(([code, path]) => [code, path]), [['missing', 'One file/msgstr[2]']]);
  assert.deepEqual(forms(undefined, 'de', '', ''), [['missing', 'One file', 6]]);
  assert.equal(pluralRule('nplurals=INTEGER; plural=EXPRESSION;'), null);
  assert.equal(pluralRule('nplurals=2; plural=process.exit();'), null);
});
test('.po files are written like gettext does', () => {
  const text = head() + '#, fuzzy, c-format\n#| msgid "x"\nmsgid "A %s"\nmsgstr "?"\n\nmsgid "B"\nmsgid_plural "%d B"\nmsgstr[0] "b"\n', options = { format: 'po', locale: 'tr', sourceLocale: 'en' };
  const edit = (path, value) => write(text, text, options, path, value).slice(head().length);
  assert.equal(edit(['A %s'], 'a "%s"\nb'), '#, c-format\nmsgid "A %s"\nmsgstr ""\n"a \\"%s\\"\\n"\n"b"\n\nmsgid "B"\nmsgid_plural "%d B"\nmsgstr[0] "b"\n');
  assert.equal(edit(['B', 'msgstr[1]'], '%d b'), '#, fuzzy, c-format\n#| msgid "x"\nmsgid "A %s"\nmsgstr "?"\n\nmsgid "B"\nmsgid_plural "%d B"\nmsgstr[0] "b"\nmsgstr[1] "%d b"\n');
  assert.throws(() => readPair('msgid "a"\nmsgstr "b" c\n', 'msgid "a"\nmsgstr "b" c\n', { format: 'po' }), error => error instanceof CatalogError && error.line === 2);
});

const xliff = (units, attributes = 'target-language="tr"') => '<?xml version="1.0"?>\n<xliff version="1.2"><file source-language="en" ' + attributes + ' original="a"><body>\n' + units + '</body></file></xliff>\n';
test('XLIFF of Angular, Symfony and version 2', () => {
  const angular = xliff('<trans-unit id="1"><source>Hi <x id="INTERPOLATION" equiv-text="{{ a }}"/> &amp; <x id="START_BOLD_TEXT"/>you<x id="CLOSE_BOLD_TEXT"/></source><target>Selam <x id="START_BOLD_TEXT"/>sen</target>\n<alt-trans><target>No</target></alt-trans></trans-unit>\n<trans-unit id="2"><source>Close</source></trans-unit>\n<trans-unit id="3" translate="no"><source>X</source></trans-unit>\n');
  assert.deepEqual(brief(own(angular, 'xliff')), [['placeholder', '1', 3, '{INTERPOLATION}', ''], ['tag', '1', 3, '</bold_text>', ''], ['missing', '2', 5]]);
  const options = { format: 'xliff', locale: 'tr', sourceLocale: 'en' };
  assert.match(write(angular, angular, options, ['1'], 'Selam {INTERPOLATION} <3'), /<target>Selam <x id="INTERPOLATION" equiv-text="\{\{ a \}\}"\/> &lt;3<\/target>\n<alt/);
  assert.match(write(angular, angular, options, ['2'], 'Kapat'), /<source>Close<\/source><target>Kapat<\/target><\/trans-unit>/);
  const symfony = xliff('<trans-unit id="a" resname="cart.count"><source>One|%count% items</source><target>%sayi% ürün</target></trans-unit>\n<trans-unit id="b"><source>Wait {{ limit }}</source><target state="needs-translation">Wait {{ limit }}</target></trans-unit>\n');
  assert.deepEqual(brief(own(symfony, 'xliff')), [['placeholder', 'cart.count', 3, '%count%', '%sayi%'], ['missing', 'b', 4]]);
  const second = '<xliff version="2.0" srcLang="en" trgLang="tr"><file id="f"><unit id="u"><segment><source>Hi <ph id="0" equiv="NAME"/></source><target>Selam</target></segment></unit></file></xliff>';
  assert.deepEqual(brief(own(second, 'xliff')), [['placeholder', 'u', 1, '{0}', '']]);
  assert.throws(() => own('<html></html>', 'xliff'), /Expected <xliff>/);
  assert.throws(() => own(angular.replace('</source>', ''), 'xliff'), /Unclosed|Unexpected/);
});
test('files with their originals find their language', () => {
  const po = 'msgid "Save it"\nmsgstr "x"\n', named = text => 'msgid "cart.title"\nmsgstr "' + text + '"\n';
  const pairs = files => ownPairs(Object.entries(files)).pairs.map(({ source, target, locale }) => [source, target, locale]);
  assert.deepEqual(pairs({ 'a/locale/pt_BR/LC_MESSAGES/django.po': po, 'a/locale/en/LC_MESSAGES/django.po': po, 'plugin-tr_TR.po': po, 'x.po': 'msgid ""\nmsgstr "Language: de\\n"\n\n' + po, 'sr@latin.po': po }),
    [['a/locale/pt_BR/LC_MESSAGES/django.po', 'a/locale/pt_BR/LC_MESSAGES/django.po', 'pt-BR'], ['plugin-tr_TR.po', 'plugin-tr_TR.po', 'tr-TR'], ['x.po', 'x.po', 'de'], ['sr@latin.po', 'sr@latin.po', 'sr']]);
  // Names have their texts in the English file.
  assert.deepEqual(pairs({ 'l/en/a.po': named('Cart'), 'l/tr/a.po': named('Sepet') }), [['l/en/a.po', 'l/tr/a.po', 'tr']]);
  assert.deepEqual(brief(check(named('Cart {n}'), named('Sepet'), { format: 'po', locale: 'tr', sourceLocale: 'en' }).issues), [['placeholder', 'cart.title', 1, '{n}', '']]);
  const count = (one, other) => head() + 'msgid "file.count"\nmsgid_plural "file.counts"\nmsgstr[0] "' + one + '"\nmsgstr[1] "' + other + '"\n';
  assert.deepEqual(brief(check(count('One file', '%d files'), count('Eine Datei', 'Dateien'), { format: 'po', locale: 'de', sourceLocale: 'en' }).issues).map(([code, path]) => [code, path]), [['placeholder', 'file.count/msgstr[1]']]);
  // The file that Angular extracts has no translations.
  assert.deepEqual(pairs({ 'messages.xlf': xliff('<trans-unit id="1"><source>A</source></trans-unit>', ''), 'messages.tr.xlf': xliff('<trans-unit id="1"><source>A b</source><target>C</target></trans-unit>', '') }), [['messages.tr.xlf', 'messages.tr.xlf', 'tr']]);
  assert.ok(hasOriginals('a.po') && !hasOriginals('a.pot'));
});

test('.properties and .resx belong to a file without a language', () => {
  const found = pairCatalogs(['m/messages.properties', 'm/messages_tr.properties', 'm/messages_pt_BR.properties', 'm/messages_en.properties', 'gradle.properties', 'build_info.properties', 'R/Text.resx', 'R/Text.zh-Hans.resx', 'n/labels_en.properties', 'n/labels_de.properties']).pairs;
  assert.deepEqual(found.map(({ source, target, locale }) => [source, target, locale]), [['R/Text.resx', 'R/Text.zh-Hans.resx', 'zh-Hans'], ['m/messages.properties', 'm/messages_pt_BR.properties', 'pt-BR'], ['m/messages.properties', 'm/messages_tr.properties', 'tr'], ['n/labels_en.properties', 'n/labels_de.properties', 'de']]);
  assert.deepEqual(languagesIn(['m/messages.properties', 'm/messages_tr.properties']), ['en', 'tr']);
});
test('.properties files of Java', () => {
  const source = "# Head\na = Hello {0}\nb:You can''t use {0}\nlong=One \\\n    two {1}\nc=On {0,date,short}\n", options = { format: 'properties', locale: 'fr', sourceLocale: 'en' };
  const target = "a=Bonjour {1}\nb=L'article {0}\nlong=Un deux {1}\nc=Le {0,date,long}\n", { issues } = check(source, target, options);
  assert.deepEqual(brief(issues), [['placeholder', 'a', 1, '{0}', '{1}'], ['placeholder', 'b', 2, '{0}', '']]);
  assert.equal(issues[1].quoted, true);
  assert.equal(fixAll(source, target, options).text, "a=Bonjour {0}\nb=L''article {0}\nlong=Un deux {1}\nc=Le {0,date,long}\n");
  // Without a doubled apostrophe nothing tells that this project uses MessageFormat.
  assert.deepEqual(check("b=The item {0}\n", "b=L'article {0}\n", options).issues, []);
  // Older files have escapes, and new texts follow them.
  assert.equal(write('x=X y\nz=Z y\n', 'x: \\u00e9t\\u00e9\n', options, ['z'], 'où'), 'x: \\u00e9t\\u00e9\nz: o\\u00f9\n');
  assert.equal(write('x=X\n', 'x=a\n', options, ['x'], ' a\nb\\'), 'x=\\ a\\nb\\\\\n');
  const old = Uint8Array.from([0x61, 0x3d, 0xe9]), { text, encoding } = decode(old, 'properties');
  assert.equal(text, 'a=é');
  assert.deepEqual(encode(text + 'ğ', encoding), Uint8Array.from([0x61, 0x3d, 0xe9, ...Buffer.from('\\u011f')]));
});
test('.resx files of .NET', () => {
  const file = items => '<?xml version="1.0"?>\r\n<root>\r\n  <!-- <data name="no"><value>x</value></data> -->\r\n' + items.map(([name, value, extra = '']) => '  <data name="' + name + '"' + extra + ' xml:space="preserve">\r\n    <value>' + value + '</value>\r\n  </data>\r\n').join('') + '</root>\r\n';
  const options = { format: 'resx', locale: 'tr', sourceLocale: 'en' }, source = file([['A', 'Copy {0} &amp; {1:N2}'], ['B', 'Close it'], ['Icon', 'AAA', ' type="System.Drawing.Icon"']]);
  assert.deepEqual(brief(check(source, file([['A', 'Kopyala {0}']]), options).issues), [['placeholder', 'A', 4, '{1:N2}', ''], ['missing', 'B', 1]]);
  assert.equal(write(source, file([['A', 'x']]), options, ['B'], '<Kapat>'), file([['A', 'x'], ['B', '&lt;Kapat&gt;']]));
  assert.equal(write(source, file([['A', 'x'], ['B', 'y']]), options, ['A']), file([['B', 'y']]));
  assert.throws(() => check(source, source.replace('</value>\r\n  </data>', '</value>'), options), CatalogError);
});

test('the command finds and corrects all of them in a folder', t => {
  const root = mkdtempSync(join(tmpdir(), 'dizelint-formats-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = { 'locale/tr/LC_MESSAGES/a.po': 'msgid "Hi %(name)s"\nmsgstr "Selam %(ad)s"\n', 'i18n/messages.tr.xlf': xliff('<trans-unit id="1"><source>Hi <x id="A"/></source><target>Selam <x id="B"/></target></trans-unit>\n'),
    'm/text.properties': 'a=Hi {0} there\n', 'm/text_tr.properties': 'a=Selam {1} orada\n', 'R.resx': '<root><data name="a"><value>Hi {0} there</value></data></root>', 'R.tr.resx': '<root><data name="a"><value>Selam {1} orada</value></data></root>' };
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  const first = JSON.parse(run('.', '--format', 'json').stdout);
  assert.deepEqual(first.map(({ target, issues }) => [target, issues.map(({ code }) => code).join()]).sort(), [['R.tr.resx', 'placeholder'], ['i18n/messages.tr.xlf', 'placeholder'], ['locale/tr/LC_MESSAGES/a.po', 'placeholder'], ['m/text_tr.properties', 'placeholder']]);
  const fixed = run('.', '--fix');
  assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr);
  assert.match(readFileSync(join(root, 'locale/tr/LC_MESSAGES/a.po'), 'utf8'), /Selam %\(name\)s/);
  assert.match(readFileSync(join(root, 'i18n/messages.tr.xlf'), 'utf8'), /Selam <x id="A"\/>/);
  assert.match(readFileSync(join(root, 'R.tr.resx'), 'utf8'), /Selam \{0\} orada/);
  assert.equal(run('locale/tr/LC_MESSAGES/a.po').status, 0);
  assert.equal(run().status, 0);
});

test('texts of .NET code count as used', () => {
  const uses = findUses([['A.cs', 'string x = Resources.Save_as; resources.ApplyResources(this.btnOk, "btnOk");'], ['M.vb', 'Dim a = My.Resources.Hello']]);
  const used = key => !!uses.use([key], 'Resources.resx');
  assert.deepEqual(['Save as', 'btnOk.Text', '$this.Text', 'Hello', 'btnGone.Text', 'Never'].map(used), [true, true, true, true, false, false]);
});
