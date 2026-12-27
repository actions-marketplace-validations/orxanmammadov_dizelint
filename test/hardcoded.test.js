import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexHardcoded, readTexts } from '../lib/hardcoded.js';
import { rewrite } from '../lib/rewrite.js';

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
test('reads Swift, Kotlin, Java, Dart and PHP files', () => {
  assert.deepEqual(texts('A.swift', 'Text("Close the page") // Text("Not this one")\nlabel.text = "Search it"\nText(verbatim: "Not this one")\nlet a = NSLocalizedString("Not this one", comment: "")\nText("hint")\nalert.addButton(withTitle: "Cancel")'), ['Close the page', 'Search it', 'Cancel']);
  assert.deepEqual(texts('A.kt', "val q = '\"'\nText(text = \"Close the page\")\nToast.makeText(context, \"Not saved yet\", 1)\nLog.d(\"Not this one\")\n@Preview\n@Composable\nfun P() { Text(\"Not this one\") }\nfun Q() { Text(\"Search\") }"), ['Close the page', 'Not saved yet', 'Search']);
  assert.deepEqual(texts('a.dart', "Text('Close the page');\nText('hint'.tr());\nTextField(hintText: \"It's your name\");\nprint('Not this one');"), ['Close the page', "It's your name"]);
  assert.deepEqual(texts('app/src/main/res/layout/a.xml', '<a android:text="Close the page" android:hint="@string/x" tools:text="Not this one" />\n<!-- <b android:text="Not this one" /> -->'), ['Close the page']);
  assert.deepEqual(texts('app/src/main/res/values/a.xml', '<a android:text="Close the page" />'), []);
  assert.deepEqual(texts('a.blade.php', '@section("title", "Not this one")\n@if ($a > 1 && f("(")) <b title="Your name">Save</b> @endif\n{{-- Not this one --}}{{ __("Not this one") }}{!! $x !!}<?php echo "Not this one"; ?>Please wait'), ['Your name', 'Save', 'Please wait']);
  assert.deepEqual(texts('A.php', '<?php # it\'s\nreturn back()->with("success", "The page was saved");'), ['The page was saved']);
});
test('a default behind a translation is not a finding', () => {
  assert.deepEqual(texts('a.tsx', '<b title={t("x") || "Your name"}>{t("y") ?? "Save"}{a || "Close"}</b>'), ['Close']);
});

const entries = catalog.map(([key]) => ({ key, source: 'l/en.json' }));
function fix(path, code, wanted = 'Save', key = 'common.save', all = entries) {
  const text = readTexts(path, code).find(({ text }) => text === wanted);
  return rewrite(path, code, [{ from: text.from, key, source: 'l/en.json' }], all).text;
}
test('--fix asks for the key in the way of each file', () => {
  const hook = 'import { useTranslation } from "x";\nconst A = () => {\n  const { t } = useTranslation();\n  return ';
  assert.equal(fix('a.tsx', hook + '<b title={t("common.name")}> Save </b>;\n};'), hook + "<b title={t(\"common.name\")}> {t('common.save')} </b>;\n};");
  assert.equal(fix('a.tsx', hook + '<b title="Save">{t("common.name")}</b>;\n};'), hook + "<b title={t('common.save')}>{t(\"common.name\")}</b>;\n};");
  assert.equal(fix('a.tsx', hook + '<b>{a ? t("common.name") : "Save"}</b>;\n};'), hook + '<b>{a ? t("common.name") : t("common.save")}</b>;\n};');
  assert.equal(fix('a.vue', "<template><b :a=\"$t('common.name')\" title=\"Save\">x</b></template>"), "<template><b :a=\"$t('common.name')\" :title=\"$t('common.save')\">x</b></template>");
  assert.equal(fix('a.vue', "<template><b>{{ $t('common.name') }}</b>\n Save\n</template>"), "<template><b>{{ $t('common.name') }}</b>\n {{ $t('common.save') }}\n</template>");
  assert.equal(fix('a.svelte', "<b title={$_('common.name')}>Save</b>"), "<b title={$_('common.name')}>{$_('common.save')}</b>");
  assert.equal(fix('a.component.html', "{{ 'common.name' | translate }}<b aria-label=\"Save\">x</b>"), "{{ 'common.name' | translate }}<b [attr.aria-label]=\"'common.save' | translate\">x</b>");
  assert.equal(fix('a.blade.php', "{{ __('en.common.name') }}<b title=\"Save\">x</b>"), "{{ __('en.common.name') }}<b title=\"{{ __('en.common.save') }}\">x</b>");
  assert.equal(fix('app/src/main/res/menu/a.xml', '<a android:title="Save"/>', 'Save', 'save'), '<a android:title="@string/save"/>');
  assert.equal(fix('A.java', 'a.setText(R.string.name); b.setText("Save");', 'Save', 'save'), 'a.setText(R.string.name); b.setText(R.string.save);');
});
test('--fix leaves a file alone when it is not certain', () => {
  const same = (path, code, ...rest) => assert.equal(fix(path, code, ...rest), code);
  same('a.tsx', 'export default () => <b>Save</b>;');
  // The function is known in another component only.
  same('a.tsx', 'const A = () => {\n  const { t } = useTranslation();\n  return t("common.name");\n};\nconst B = () => {\n  return <b>Save</b>;\n};');
  same('a.tsx', 'const A = () => {\n  const t = useTranslations("common");\n  return <b title={t("name")}>Save</b>;\n};');
  same('a.tsx', 'import { t } from "x";\nt("other.a"); t("other.b"); t("common.name");\nconst a = <b>Save</b>;');
  // Nothing shows that this file has keys in its texts, or how it asks for them.
  same('A.swift', 'Text("Save")', 'Save', 'save');
  same('a.dart', "Text('Save');", 'Save', 'save');
  same('A.kt', 'a = R.string.name; Text("Save")', 'Save', 'save');
  // Two catalogs have the first key, and only one has the second.
  same('a.tsx', 'import { t } from "x";\nt("common.name");\nconst a = <b>Save</b>;', 'Save', 'common.save', [...entries, { key: 'common.name', source: 'other/en.json' }]);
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
  return { write, read: path => readFileSync(join(root, path), 'utf8'), run: (file, ...args) => spawnSync(process.execPath, [file, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, npm_command: '', GITHUB_ACTIONS: '', GITHUB_WORKSPACE: root } }) };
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
test('--fix knows Astro, Flutter and Swift', () => {
  assert.equal(fix('a.astro', '---\nimport { t } from "x";\n---\n<b title={t("common.name")}>Save</b>'), '---\nimport { t } from "x";\n---\n<b title={t("common.name")}>{t(\'common.save\')}</b>');
  const names = ['save', 'name'].map(key => ({ key, source: 'l/en.json' })), dart = code => fix('a.dart', code, 'Save', 'save', names);
  const widget = body => 'class A extends StatelessWidget {\n  Widget build(BuildContext context) {\n    ' + body + '\n  }\n}\n';
  for (const way of ['AppLocalizations.of(context)!.', 'context.t.', 'context.l10n.'])
    assert.equal(dart(widget('final a = ' + way + "name;\n    return const Column(children: const [Text('Save'), Text(' ')]);")), widget('final a = ' + way + 'name;\n    return Column(children: [Text(' + way + "save), Text(' ')]);"));
  assert.equal(dart("a = 'name'.tr();\nb = Text('Save');"), "a = 'name'.tr();\nb = Text('save'.tr());");
  // "const" of a neighbour stays.
  assert.equal(dart(widget("return Column(children: [Text(context.t.name), const Text(' '), const Text('Save')]);")), widget("return Column(children: [Text(context.t.name), const Text(' '), Text(context.t.save)]);"));
  const same = code => assert.equal(dart(code), code);
  // No context in this function, in this field and in a constant.
  same(widget('return Text(context.t.name);') + "String f() { return g(label: 'Save'); }\n");
  same("class B extends StatelessWidget {\n  final a = Text('Save');\n  Widget build(BuildContext context) => Text(context.t.name);\n}");
  same(widget("const a = Text('Save');\n    return Text(context.t.name);"));
  const apple = ['save', 'user.name'].map(key => ({ key, source: 'a/en.lproj/Localizable.strings' })), swift = (code, all = apple) => fix('A.swift', code, 'Save', 'save', all.map(entry => ({ ...entry })));
  const run = (code, source = 'a/en.lproj/Localizable.strings') => { const text = readTexts('A.swift', code).find(({ text }) => text === 'Save'); return rewrite('A.swift', code, [{ from: text.from, key: 'save', source }], apple).text; };
  assert.equal(run('Text("user.name")\nButton("Save") { }'), 'Text("user.name")\nButton("save") { }');
  assert.equal(run('a = String(localized: "user.name")\nb.addButton(withTitle: "Save")'), 'a = String(localized: "user.name")\nb.addButton(withTitle: String(localized: "save"))');
  assert.equal(run('a = NSLocalizedString("user.name", comment: "Name")\nb.text = "Save"'), 'a = NSLocalizedString("user.name", comment: "Name")\nb.text = NSLocalizedString("save", comment: "")');
  assert.equal(run('Text("user.name")\nButton("Save") { }', 'a/en.lproj/Other.strings'), 'Text("user.name")\nButton("Save") { }');
});
test('a text with a value inside', () => {
  const values = [...catalog, ['hello', 'Hello {name}, welcome'], ['Sent to %@ now', 'Sent to %@ now', 'a/en.lproj/Localizable.strings'], ['printf', 'Please wait %1$s now']];
  const read = (path, code) => { const index = indexHardcoded(values); index.add('vocabulary.tsx', 't("hint")'); index.add(path, code); return index.finish({ every: true }).texts.map(({ text, keys }) => text + (keys ? ' = ' + keys : '')); };
  assert.deepEqual(read('a.tsx', 'const a = <b title={`Hello ${f({ a: "}" })}, welcome`}>x</b>; toast.error(`Please wait ${n} now`); toast.error(`${a}px ${b}`); toast.error(`https://a.b/${c} please wait`);'), ['Hello {…}, welcome = hello', 'Please wait {…} now = printf']);
  assert.deepEqual(read('a.dart', "Text('Hello ${a['b']}, welcome');\nText('$name');\nText('Costs \\$5 please wait');"), ['Hello {…}, welcome = hello', 'Costs $5 please wait']);
  assert.deepEqual(read('A.kt', 'Text("Please wait $name now")'), ['Please wait {…} now = printf']);
  // SwiftUI looks this one up by itself, with "%@" for the value.
  assert.deepEqual(read('A.swift', 'Text("Sent to \\(name) now")\nText("Please wait \\(f("a")) now")'), ['Please wait {…} now = printf']);
  assert.deepEqual(read('A.php', '<?php\nreturn back()->with("success", "Please wait {$a->b} now");'), ['Please wait {…} now = printf']);
});
test('--fix leaves texts with a value to a person', t => {
  const code = 'import { t } from "x";\nt("save");\nexport default () => <b title={`Error: ${e}`}>{t("save")}</b>;\n';
  const p = project(t, { ...files, 'l/en.json': '{"save":"Save","bad":"Error: {error}"}', 'l/tr.json': '{"save":"Kaydet","bad":"Hata: {error}"}', 'src/a.jsx': code });
  const result = p.run(cli, 'hardcoded', '--fix');
  assert.match(result.stdout, /Error: \{…\}" {2}→ bad/);
  assert.equal(p.read('src/a.jsx'), code);
});
test('--fix changes the files and lists the rest', t => {
  const p = project(t, { ...files, 'l/en.json': '{"save":"Save","sign":"Please sign in","open":"Open","state":"Open","a":"Close","b":"Close"}', 'l/tr.json': '{"save":"Kaydet","sign":"x","open":"Aç","state":"Açık","a":"Kapat","b":"Kapat"}', 'src/a.jsx': 'import { t } from "i18n";\r\nexport default () => <div title={t("sign")}>\r\n<b>Save</b><b>Open</b><b>Close</b>\r\n<b>Could not sign in</b></div>;\r\n' });
  const result = p.run(cli, 'hardcoded', '--fix');
  assert.equal(result.status, 0, result.stderr);
  // "Open" is two different words in Turkish, so a person has to choose.
  assert.equal(p.read('src/a.jsx'), 'import { t } from "i18n";\r\nexport default () => <div title={t("sign")}>\r\n<b>{t(\'save\')}</b><b>Open</b><b>{t(\'a\')}</b>\r\n<b>Could not sign in</b></div>;\r\n');
  assert.match(result.stderr, /corrected 2 texts in 1 file/);
  assert.match(result.stdout, /"Open" {2}→ open or state/);
  assert.match(p.run(cli, 'hardcoded', '--fix').stderr, /nothing to correct/);
});
