# DizeLint

[**Try DizeLint in your browser**](https://orxanmammadov.github.io/dizelint/) · [Download for offline use](https://github.com/orxanmammadov/dizelint/raw/refs/heads/main/index.html) · [Türkçe](README.tr.md) · [Contributing](CONTRIBUTING.md)

Find outdated translations, broken variables and missing keys in JSON, JavaScript, TypeScript, Flutter ARB, Android XML, Apple .strings, .stringsdict and .xcstrings, PHP and YAML files before a release. Review suggested edits in your browser, or check a set of catalogs in CI. Both use the same JavaScript engine.

For example, translating `{{city}}` as `{{şehir}}` breaks the connection to the application. Moving a percent sign from `{percent}%` to `%{percent}` is fine. DizeLint flags the first change and accepts the second.

[![The start page of DizeLint with the three kinds of problems it finds](preview.png)](https://orxanmammadov.github.io/dizelint/)

## Find outdated translations

Someone rewords an English text, and every other language keeps the old meaning. No key is missing, so nothing warns you. DizeLint finds these texts in the Git history. It needs no account, no lock file and no setup, and it also finds changes from before you started to use it.

```text
$ dizelint src/lang --only outdated
DizeLint · outdated · 25 source texts changed after they were translated
  src/lang/en.json:717  /clearAllEventsMsg  2026-04-20
    was  Are you sure want to delete all events?
    now  Are you sure you want to delete all events for all monitors? This permanently removes associated mes…
    11 languages: bar, bn, da-DK, de-CH, de-DE, fa, hu, id-ID, ko-KR, vls, zh-TW
```

This is real output for [Uptime Kuma](https://github.com/louislam/uptime-kuma) from December 2026. In the browser, [open a GitHub project](#check-a-github-project), and choose **Find them** under **Outdated translations** to see both versions of the text with their differences.

For each translation, DizeLint looks up when its line last changed, reads what the source said at that time and compares it with today. Changes to punctuation, case, variables, tags, articles or a single letter are left out, and so are common English paraphrases such as “do you want to” and “would you like to”. DizeLint does not understand the meaning, so findings are warnings and some translations will still fit.

- `--outdated` adds the check to the other rules, `--only outdated` runs it alone. It works for every file type except `.stringsdict` sentences.
- `--since main` limits it to source texts that changed after that branch or commit.
- To accept what still fits, save a report with `--format json` and pass it as [`--baseline`](#introduce-checks-to-a-project-with-existing-issues). A text returns when its source changes again.
- A correction of the variables or a new line order can hide an older change. Renamed files are followed, renamed keys are not.
- The page compares all languages and all source files with the whole history, also under earlier names. GitHub allows 60 requests an hour without an account. If they run out, the page keeps what it has and goes on later. For a folder with more than three source files it reads the shared history, where it can miss a text that was changed and then changed back.

In a pull request, the action names the languages that still have the old text. It only looks at source texts that the pull request changes. It needs the whole history:

```yaml
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          persist-credentials: false
          fetch-depth: 0
      - uses: orxanmammadov/dizelint@v0.22.0
        with:
          directory: locales
          outdated: 'true'
```

`"outdated": true` in the settings file does the same for every run.

### Leave out changes that mean the same

DizeLint compares words, not meaning. A language model can go through the changes and hide those where the translation still fits:

```sh
dizelint src/lang --only outdated --judge "ollama run llama3.2"
```

`--judge` runs any program that reads a question from its standard input and prints lines such as `1: same`. Each change is asked about once, not once per language. Hidden texts are listed on standard error, and a text without an answer stays in the list. Whether the texts leave your computer depends on the program you choose.

On the page, **Ask an AI about the meaning** uses the model built into Chrome, which runs on your device, or gives you the question to copy into any other AI. Models make mistakes, so the page can bring hidden texts back.

## Check a GitHub project

Open the page and enter an address such as `github.com/owner/name`. DizeLint lists every language of the project with its progress and its broken texts, without a clone or an installation. For a very large project, add its language folder, as in `github.com/owner/name/tree/main/locales`.

**Show on GitHub** opens the line of a finding. **Report to the project** writes the broken translations as Markdown with a link to each line, for you to review and send. Ask someone who speaks the language, and read the contribution guide first. Many projects translate on Weblate or Crowdin and want corrections there.

This works for public projects only and is the only part of the page that uses the network. It asks GitHub for file names, texts and earlier versions of the project. Your own files are not sent. GitHub allows 60 requests per hour without signing in, and opening a project takes two or more. Add `#owner/name` to the address of the page to open a project directly.

For example, [open the translations of NewPipe](https://orxanmammadov.github.io/dizelint/#TeamNewPipe/NewPipe).

## Try it offline

Download [index.html](index.html), save it locally and open it in a recent browser. Choose **Open an example** for a small app with a finished Azerbaijani translation and a Turkish one with five intentional problems. Each problem says what is wrong and what people see. Correct the text, **Save**, and **Undo** if you change your mind.

### See every language at once

Choose **Open a folder**, or drop a folder or several files on the page. DizeLint pairs them by name, as described in [Check a whole folder](#check-a-whole-folder), and shows a card for each language. The percentage is the share of source messages that have a translation without errors that differs from the source, apart from names and short labels. It does not judge the wording.

Select a card to review that language. A dot marks changes that you have not downloaded. Files that a language lacks are listed as new, so you can write and download them. Undo works separately for each file. **Options** saves the findings of all languages as JSON, which can serve as a CLI baseline when the paths match. **Scan the code** compares an opened folder or GitHub project with its code. It lists keys that no source has and can remove unused extra keys in all languages. Every supported file type opens on the page. Edits keep the layout, quotes and comments of the file. A value that is code, or shared by several keys, has to be changed by hand, and so does a key that shares its line or value in a way that would change another one. **Apply all suggestions** corrects the variables of every language at once, and Undo takes that back. When several files changed, they are downloaded as one ZIP file with their folders.

### Compare two files

Choose **Compare two files** and select them, or paste their contents. **Download corrected file** saves the changed translation as a new file. **Options** exports the findings, including possible replacement strings. Check that file for private content before sharing it.

Files stay in memory. The page includes its fonts and scripts, uses the network only when you open a GitHub project, and has a 5 MB per-file limit. Close the tab to discard edits. The editor keeps up to twelve undo steps.

## Check a pull request with GitHub Actions

Use this workflow in a repository with two or more catalogs. Adjust the paths to match your project. The action includes its dependencies. It does not install or run code from the repository it reviews.

```yaml
name: Review translations
on: pull_request
permissions:
  contents: read
jobs:
  translations:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          persist-credentials: false
      - uses: orxanmammadov/dizelint@v0.22.0
        with:
          source: locales/en.json
          targets: |
            locales/tr.json
            locales/az.json
```

To check every language in a folder, replace `source` and `targets` with `directory`. New translations are then picked up without editing the workflow. Set `source-language` if the reference is not English.

```yaml
        with:
          directory: locales
```

The action checks existing translations by default. Variable mismatches, invalid ICU, blank strings and changed types fail the check. Use `coverage: 'true'` to require missing keys and flag extra ones and untranslated text. Each run adds a table of languages to its summary page. Set `summary: 'false'` to leave it out. Use `syntax: icu` or `syntax: simple` to override automatic detection.

### Spot text left in the original language

A translated plural can preserve its variables and still show **all 5 koltuk**. The new action and standalone reviewer compare words next to `#` and multi-word fragments within the same ICU case. The warning points to the key and branch. Review it with a speaker of the language. Product names and shared vocabulary can be intentional. Set `copied: 'false'` to disable these warnings.

Run the same check locally with Node.js 20+ and the bundled [review.cjs](review.cjs). Use paths relative to your project root, one argument per file, or a single folder.

```sh
node review.cjs examples/en.json examples/az.json
node review.cjs examples
```

This reviewer does not need an npm install. The offline HTML editor and the original CLI still focus on structural checks. The branch heuristic cannot identify every untranslated word or validate meaning.

## Check files in a terminal

Use Node.js 20 or newer. From a checkout of this repository, run

```sh
npm ci
npm test
node bin/dizelint.js examples/en.json examples/az.json
node bin/dizelint.js examples/en.json examples/tr.json --only placeholder,icu
node bin/dizelint.js examples
```

The first comparison passes. The second finds two variable problems and returns exit code 1. The third checks every translation in the folder. To use the CLI from other directories, run `npm link` in your checkout or install an archive built with `npm pack`.

```text
dizelint [--syntax auto|simple|icu|laravel] [--only RULES] [--strict] [--locale TAG]
         [--format text|json|github|table|markdown] [--fix] [--prune] [--code FOLDER|FILE] [--keep PATTERN] [--outdated] [--since BRANCH|COMMIT] [--judge COMMAND] [--baseline REPORT.json]
         [--config FILE] SOURCE TARGET [MORE ...]

dizelint [options] [--source-language TAG] [--ignore PATTERN] FOLDER [MORE_FOLDERS ...]
```

### Check a whole folder

`dizelint locales` finds the English catalogs below `locales` and compares each with its translations. It recognizes

- one file per language, `en.json` and `tr.json`, also `app_en.json` and `app_tr.json`, or `enUS.ts` and `trTR.ts`
- one folder per language, `en/common.json` and `tr/common.json`, at any depth
- a language inside the file name, `en.common.json` or `messages.en.json`

With one folder per language, a file that a language lacks entirely is reported as one `missing` finding. Use `--source-language de` when the reference is not English. Hidden folders, `node_modules` and symbolic links are skipped. Composer's `vendor` folder is skipped too, while Laravel's `lang/vendor` is checked. Files with an unknown language code and PHP or JavaScript files that hold no catalog are named on standard error. Only translations with findings are listed, followed by a total. A folder without any pair is an error, so a wrong path cannot pass unnoticed.

| Rule | Checks |
| --- | --- |
| `duplicate` | A key written twice, so its first text is lost. A warning if both texts are equal |
| `placeholder` | Lost, added or renamed variables and changed ICU selectors |
| `icu` | Invalid ICU syntax on either side of a compared message |
| `missing` | Absent source keys in the translation |
| `blank` | Empty or whitespace-only translations of nonempty messages |
| `type` | A change of JSON type, including an object becoming an array |
| `extra` | Target-only keys, reported as warnings |
| `tag` | Lost, added or unclosed markup such as `<b>` or `<0>`, reported as warnings |
| `plural` | A plural form the target language needs, such as Polish `_many`, reported as warnings |
| `untranslated` | Text that still equals the source, reported as a warning |
| `outdated` | Translations of a source text that changed later, reported as warnings. Only with `--outdated` |

Use `--only placeholder,icu` for incomplete locales. An unreadable catalog does not stop the others from being checked, and the exit code is still 2. Exit codes are **0** for a pass, **1** for findings that fail the check and **2** for bad arguments, unreadable files or invalid input. Warnings fail only with `--strict`. GitHub annotations point at the target key or the nearest existing parent for a missing key. Source ICU errors point at the source.

### Correct renamed variables

`dizelint locales --fix` replaces a variable when a message lacks exactly one and has exactly one unknown, for example `{şehir}` instead of `{city}`. Several variables are replaced when they differ only in case, `-` or `_`, such as `{filtertype}` instead of `{filterType}`. Only the variable changes. Quotes, comments and layout stay as they are. Findings hidden by `--only` or a baseline stay untouched. Everything else needs a translator and is still reported. It works for every file type. In Laravel files a suffix cannot be told apart from an unknown name, so `:adın` becomes `:name` and the suffix has to be added again. Commit your work first and review the difference.

### Remove unknown keys

`dizelint locales --prune` removes the keys that the source does not have, in every file type. Everything else in the file stays as it is. A key that cannot be removed safely is left and counted. Keys that the code may use stay, and the output names the file. For this the current folder is read, or the folders given with `--code`. Without any code nothing is removed, unless you pass `--code none`.

A key counts as used when it is written in the code (`t('cart.title')`, `R.string.title`, `l10n.title`), when the code builds it (`'error.' + code`, `` `status.${name}.label` ``), or when a framework reads it, as with `validation.php`. A group is judged key by key.

Keys can also come from a database or a server. There are three ways to name them:

- SQL, CSV, JSON, YAML and TOML files in the project, such as seeds, are read like code.
- `--code export.csv` reads a file with keys, for example an export of the database. Add `--code .` to read the project too.
- `--keep "errors.*"`, or `"keep": ["errors.*"]` in the settings file, protects keys that are managed elsewhere. `*` stands for any text.

Commit first and review the difference. `--ignore` hides translations, not code. Files over 1 MB are not read, and `--prune` names them. `--ignore`, `--only` and a baseline limit it like `--fix`.

### Find keys that the source lacks

```sh
dizelint locales --code src
```

This reports calls such as `t('cart.titel')`, `$t()`, `__()`, `<Trans i18nKey>` and `<FormattedMessage id>` whose key is in no source catalog, so people would see the key itself. The rule is called `undefined`. A call with a default text is a warning. Only keys with a group that a catalog has (`cart`) are reported, because others may belong to a library. Tests and comments are left out. Set `"code": ["src"]` in the settings file to include it in every run and in the GitHub Action.

### Compare languages

```text
$ dizelint examples --format table
Language          Ready             Broken  Missing  Untranslated
Turkish (tr)      ███████░░░   77%       3        1             0
Azerbaijani (az)  ██████████  100%       0        0             0
```

**Ready** is the share of source messages that have a translation without errors that differs from the source, apart from names and short labels. `--format markdown` prints the same table for a pull request. The table always covers all rules, while `--only` and `--baseline` decide the exit code.

### Plural keys

Catalogs with one key per plural form (`day_one`, `day_other`, or nested `one` and `other`) follow the rules of the target language. Japanese does not need `day_one`, and a Russian `day_few` is compared with the source's `day_other`. A translation may write "one day" without `{{count}}` only where that form covers a single number. In Russian, `one` also means 21, so the variable must stay.

### Text left in the source language

`untranslated` reports a translation that equals its source when it contains at least two ordinary lowercase words, such as "Forgot your password?". Names and short labels such as "Email", "QR Code" or "Save changes" can be the same on purpose and are not reported. The rule needs to know both languages and skips variants of one language, such as `en` and `en-GB`.

The language comes from the file name or its folder, for example `tr.json`, `messages.az.json` or `locales/pt_BR/common.json`. Set `--locale` when the path does not say it.

### JavaScript and TypeScript files

Files such as `locales/en.ts` that contain `export default { … }`, `module.exports = { … }` or a single exported object are read as data. DizeLint never runs them. Types, comments, constants from the same file, spreads, joined strings and `defineX({ … })` are understood. A value that needs JavaScript to compute, such as a function, an import or a template with `${…}`, only has to exist. If an object spreads something from another file, its missing and extra keys are not reported.

### PHP language files

Files such as `lang/en/auth.php` that contain `return [ … ];` are read as data. DizeLint never runs PHP. Strings, joined strings, numbers and nested arrays are understood. A value that needs PHP to compute, such as `env('NAME')`, only has to exist.

Laravel's `:name` variables are compared without regard to case, order or repetition, because `:name`, `:Name` and `:NAME` print the same value. Suffixes such as `:nameın` keep working in Laravel and are accepted. Use `--syntax laravel` for Laravel's JSON files, where a colon could otherwise be plain text.

### Flutter ARB files

Files ending in `.arb` work everywhere, including the browser page and `--fix`.

- Keys that start with `@`, such as `@title`, describe a message and are not compared.
- A `@@locale` that contradicts the file name is an error, because Flutter refuses to build with it.

In `.arb` and all other ICU messages, a language may use only the plural branches it needs. `{n, plural, =1 {one day} other {# days}}` may become `{n} gün`, but dropping the printed number is an error.

### Android resources

`values/strings.xml` is compared with `values-tr/strings.xml`, `values-pt-rBR/strings.xml` or `values-b+sr+Latn/strings.xml`, in every module of a project. The `values` folder is taken as English. Set `--source-language` if it is not.

- `<string>`, `<plurals>` and `<string-array>` are checked. Other resources, `translatable="false"` and folders such as `values-night` are left out.
- Variables such as `%1$s` and `%,d` may move and repeat. A plural form for a single number may leave the number out.
- Android shows the `values` text when a translation is missing. Use `--only placeholder,type,blank,plural,tag` to look for broken translations first.

### Apple .strings, .stringsdict and .xcstrings files

`en.lproj/Localizable.strings` is compared with `tr.lproj/Localizable.strings` and every other language folder. `Base.lproj` counts as the source if there is no `en.lproj` file.

- `%@`, `%lld`, `%.1f` and `%2$@` are variables. Swapping an unnumbered `%@` and `%d` is an error, because the app can crash. DizeLint suggests the numbered form, such as `%2$@ … %1$d`.
- UTF-8 and UTF-16 files work, and a corrected file keeps its encoding. Comments stay where they are.
- Property lists saved as `.strings` are not read.

In `.stringsdict` files each sentence is put together from its plural forms before it is compared, so a language may split it in its own way. Missing `few` or `many` forms are warnings. Texts for a screen width are not compared. For a missing text the page asks for the sentence and for every form that the language needs, and writes the whole entry.

String catalogs (`.xcstrings`) hold every language in one file. Pass the file or its folder, as in `dizelint Localizable.xcstrings`.

- The source language is the one in the file. A text without an entry for that language is its own key, as in Xcode. If the key is only a name, such as `BUTTON_SAVE`, its variables cannot be compared.
- Texts marked as `new` count as missing. Texts with `shouldTranslate: false`, and unused ones that a language lacks, are left out.
- Plural and device forms are checked. Texts with `substitutions` are compared as whole sentences.
- A correction rewrites only the entry of that text, in the layout of Xcode, and marks it as `translated`.

### YAML files

Files ending in `.yml` or `.yaml` are read as Rails, Symfony, vue-i18n and similar catalogs.

- A language at the top, as in Rails (`tr:`), is not part of the keys. A Turkish file that still starts with `en:` is an error, because Rails would ignore its messages.
- One text may stand in for a nested `one` and `other`, and the reverse. Each text must keep the variables.
- `%{name}` and `%name%` are variables. Symfony choices such as `{0} None|{1} One|]1,Inf[ %count%` may differ in number.
- Values are compared as text, so `yes` and `'yes'` are the same. A key without a value is a blank translation. Aliases and merge keys work.
- Date formats such as `%d %B %Y` may differ.

### Keep settings in a file

Put `dizelint.config.json` in the folder where you run the command, then run `dizelint` without arguments.

```json
{
  "folders": ["lang", "resources/js/locales"],
  "sourceLanguage": "en",
  "ignore": ["lang/vendor", "**/drafts/*.json"],
  "only": ["placeholder", "icu", "tag"],
  "strict": true
}
```

`syntax` and `baseline` can be set too. Command line options win over the file, and `--ignore` adds to its list. A pattern without a slash matches a file or folder name anywhere. Other patterns match the path as DizeLint prints it. An unknown setting is an error, so typos cannot disable a check. The GitHub Action reads the file from the root of the repository. Its inputs win over the file, and without `directory`, `source` and `targets` it checks the `folders`. Baseline and folder paths are relative to the root.

### Introduce checks to a project with existing issues

Save a report once. This first command still exits with 1 when it finds errors.

```sh
dizelint en.json tr.json az.json --format json > accepted.json
dizelint en.json tr.json az.json --baseline accepted.json --format github
```

Keep the same relative file names. Baseline matching uses the file pair, JSON Pointer, rule, types and token differences. Moving a line is harmless. A different missing variable is reported. Periodically regenerate and review the full baseline to retire fixed entries. Do not regenerate it in the same job that checks changes.

### Use as a library

```js
import { check } from './lib/check.js';

const result = check('{"greeting":"Hi {name}"}', '{"greeting":"Selam {ad}"}');
console.log(result.issues[0].suggestion); // Selam {name}
```

Pass `{ format: 'arb' }`, `{ format: 'js' }`, `{ format: 'php' }`, `{ format: 'strings' }`, `{ format: 'stringsdict' }`, `{ format: 'xcstrings' }` (the same text twice, with a `locale`), `{ format: 'xml' }` or `{ format: 'yaml' }` as the third argument for other files. Inputs are UTF-8 JSON or ARB objects, PHP arrays, Apple strings, Android resources or YAML mappings, nested up to 100 levels. Each issue includes a typed path, a JSON Pointer and one-based line numbers. The checked count tracks source leaves, counting a type mismatch once and skipping that subtree. Extra subtrees yield one warning each.

## Scope and trade-offs

- **Auto** selects ICU when either side contains a typed ICU argument. Otherwise **simple** recognizes common brace forms, including `{{name}}`, `{0}` and `{name}`, a subset of printf slots such as `%s`, `%d` and `%2$s`, Go's `%[2]s` and `%v`, Python's `%(name)s` and formatted .NET slots such as `{0:N2}` (the format itself may change). A percentage followed by a suffix, as in Turkish `%50si`, is left alone. It checks repeated variables and allows named arguments to move. Literal code examples may need manual review.
- **ICU** uses FormatJS and compares argument names and types, select labels, plural offsets and exact-number branches. It allows language-specific plural categories. The comparison is across the whole message. It does not validate each branch separately, number styles or the placement of `#`.
- The checker does not judge meaning or translate text. Tags are compared by name, without their attributes. Check suggested replacements in the application. Only simple tokens with one clear replacement receive suggestions.

## Build and license

Run `npm run build` to regenerate the standalone page, action bundle and dependency notices. This project's [CI](.github/workflows/ci.yml) checks its own English and Turkish interface catalogs.

[MIT](LICENSE) · [Third-party notices and font licenses](THIRD_PARTY.txt)
