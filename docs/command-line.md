[← DizeLint](../README.md)

# Command line

## Start

Use Node.js 20 or newer. `dizelint` without arguments looks for the texts below the current folder and shows what is broken, with examples. Folders for tests and samples are left out if there is anything else. Every option works without a folder too, except `--prune`.

```text
dizelint
dizelint init [FOLDER ...]
dizelint accept
dizelint unused [--remove]
dizelint hardcoded [--fix]
dizelint rename OLD.KEY NEW.KEY [FOLDER ...]
dizelint fill [LANGUAGE ...]
dizelint export [LANGUAGE ...] [--outdated]
dizelint import FILE.xlsx ...

dizelint [--syntax auto|simple|icu|laravel] [--only RULES] [--strict] [--locale TAG]
         [--format text|json|github|gitlab|table|markdown] [--fix] [--prune] [--code FOLDER|FILE] [--keep PATTERN] [--outdated] [--since BRANCH|COMMIT] [--judge COMMAND] [--against BRANCH|COMMIT] [--baseline REPORT.json]
         [--config FILE] SOURCE TARGET [MORE ...]

dizelint [options] [--source-language TAG] [--ignore PATTERN] FOLDER [MORE_FOLDERS ...]
dizelint [options] FILE
```

To work on a checkout of this repository, run `npm ci`, `npm test` and `node bin/dizelint.js examples`.

## Set up a project

`dizelint init`, run in the main folder of a repository, writes up to three files and changes nothing else:

- `dizelint.config.json` with the folders it found and the rules for broken texts. When it finds the code that shows these texts, the settings get `"code"` too, so [missing keys](#find-keys-that-the-source-lacks) and [unfilled variables](#find-variables-that-the-code-never-fills-in) are part of the check. `--code none` leaves the code out. Missing translations are not among them, because every new text would fail the check until all languages have it. Add `"missing"` to `only` if you want that.
- `dizelint.baseline.json` with the problems that you already have, one per line. Only new ones are reported.
- `.github/workflows/translations.yml`, which checks every pull request. If another workflow has that name already, it is called `dizelint.yml`. It is left out for projects on other hosts.

Existing files are never overwritten. `dizelint accept` writes the baseline again with all current findings, for example after a false alarm. To remove DizeLint, delete the three files.

## Check a whole folder

`dizelint locales` finds the English catalogs below `locales` and compares each with its translations. It recognizes

- one file per language, `en.json` and `tr.json`, also `app_en.json` and `app_tr.json`, or `enUS.ts` and `trTR.ts`
- one folder per language, `en/common.json` and `tr/common.json`, at any depth
- a language inside the file name, `en.common.json` or `messages.en.json`

A file may name its language above the texts, as in `{ "tr": { … } }`. This name is no key.

With one folder per language, a file that a language lacks entirely is reported as one `missing` finding. Use `--source-language de` when the reference is not English. Hidden folders, `node_modules` and symbolic links are skipped. Composer's `vendor` folder is skipped too, while Laravel's `lang/vendor` is checked. Files with an unknown language code and PHP or JavaScript files that hold no catalog are named on standard error. Only translations with findings are listed, followed by a total. A folder without any pair is an error, so a wrong path cannot pass unnoticed.

| Rule | Checks |
| --- | --- |
| `hardcoded` | A text that is [written in the code](#find-texts-that-are-written-in-the-code), reported as a warning. Only when `--only` names it |
| `duplicate` | A key written twice, so its first text is lost. A warning if both texts are equal |
| `placeholder` | Lost, added or renamed variables and changed ICU selectors |
| `icu` | Invalid ICU syntax on either side of a compared message |
| `missing` | Absent source keys in the translation |
| `blank` | Empty or whitespace-only translations of nonempty messages |
| `type` | A change of JSON type, including an object becoming an array |
| `extra` | Target-only keys, reported as warnings |
| `tag` | Lost, added or unclosed markup such as `<b>` or `<0>`, reported as warnings |
| `number` | Another number than in the source, as in "8 characters" and "6 karakter", reported as a warning |
| `opposite` | Two English texts such as "Show" and "Hide" with the same translation, reported as a warning |
| `foreign` | Words in the letters of another language, such as `문의` in a Japanese text, reported as a warning |
| `link` | Markdown links that a space or another sign broke, such as `[here] (https://…)`, reported as a warning |
| `plural` | A plural form the target language needs, such as Polish `_many`, reported as warnings |
| `untranslated` | Text that still equals the source, reported as a warning |
| `outdated` | Translations of a source text that changed later, reported as warnings. Only with `--outdated` |

Use `--only placeholder,icu` for incomplete locales. An unreadable catalog does not stop the others from being checked, and the exit code is still 2. Exit codes are **0** for a pass, **1** for findings that fail the check and **2** for bad arguments, unreadable files or invalid input. Warnings fail only with `--strict`. GitHub annotations point at the target key or the nearest existing parent for a missing key. Source ICU errors point at the source.

## Check one file

`dizelint locales/tr.json` compares this language with the original beside it and leaves out all others. For the original itself, as in `dizelint locales/en.json`, it lists only problems of that file, such as a key written twice.

## Only new problems

```sh
dizelint --against main
```

lists the problems that `main` does not have, so a project with many old ones can start without any settings. It reads the files as they were where your branch began and compares the findings, not the lines: a text that moved is not new, while a changed English text that breaks an old translation is. Files that Git does not know yet count too, and `--fix` corrects only what is new.

Without `--only` or settings it looks for broken texts, as `init` does. New texts that still wait for their translation do not fail the check. Add `--only missing,placeholder` and so on for another choice. With `--code`, a finding in the code is new when its line or the text it asks for changed.

`--against HEAD` lists what you have not committed yet. In CI the whole history has to be there, as with `fetch-depth: 0` in `actions/checkout`.

## Correct renamed variables

`dizelint locales --fix` replaces a variable when a message lacks exactly one and has exactly one unknown, for example `{şehir}` instead of `{city}`. Several variables are replaced when they differ only in case, `-` or `_`, such as `{filtertype}` instead of `{filterType}`. Only the variable changes. Quotes, comments and layout stay as they are. Findings hidden by `--only` or a baseline stay untouched. Everything else needs a translator and is still reported. It works for every file type. In Laravel files a suffix cannot be told apart from an unknown name, so `:adın` becomes `:name` and the suffix has to be added again. Commit your work first and review the difference.

## Remove unknown keys

`dizelint locales --prune` removes the keys that the source does not have, in every file type. Everything else in the file stays as it is. A key that cannot be removed safely is left and counted. Keys that the code may use stay, and the output names the file. For this the current folder is read, or the folders given with `--code`. Without any code nothing is removed, unless you pass `--code none`.

A key counts as used when it is written in the code (`t('cart.title')`, `R.string.title`, `l10n.title`), when the code builds it (`'error.' + code`, `` `status.${name}.label` ``), or when a framework reads it, as with `validation.php`. A group is judged key by key.

Keys can also come from a database or a server. There are three ways to name them:

- SQL, CSV, JSON, YAML and TOML files in the project, such as seeds, are read like code.
- `--code export.csv` reads a file with keys, for example an export of the database. Add `--code .` to read the project too.
- `--keep "errors.*"`, or `"keep": ["errors.*"]` in the settings file, protects keys that are managed elsewhere. `*` stands for any text.

Commit first and review the difference. `--ignore` hides translations, not code. Files over 1 MB are not read, and `--prune` names them. `--ignore`, `--only` and a baseline limit it like `--fix`.

## Find keys that the source lacks

```sh
dizelint locales --code src
```

This reports calls such as `t('cart.titel')`, `$t()`, `__()`, `<Trans i18nKey>` and `<FormattedMessage id>` whose key is in no source catalog, so people would see the key itself. The rule is called `undefined`. A call with a default text is a warning. Only keys with a group that a catalog has (`cart`) are reported, because others may belong to a library. Tests and comments are left out. Set `"code": ["src"]` in the settings file to include it in every run and in the GitHub Action.

## Find variables that the code never fills in

The same command compares the variables of a text with the ones the code hands over. The rule is called `unfilled`. For example, the text is `"Request timed out during {phase}. {message}"` and the code says:

```js
t('error.timeout', { phase: error.phase })
```

People then see a gap or `{message}`, in every language, and no comparison of translations can find it.

- It reads `t()`, `$t()`, `tc()`, `translate()`, `formatMessage()`, `<Trans>`, `<FormattedMessage>` and `<i18n-t>` with its slots, in JavaScript, TypeScript, Vue, Svelte, Astro and HTML files. PHP, Swift, Kotlin and Dart are not read for this.
- A call counts only when everything it hands over is written there. `t('key', values)` and `t('key', { ...values })` are left alone.
- A call that hands over some variables but not all is an error. A call without any is a warning, because the code may fill the text in later.

`dizelint locales --code src --only undefined,unfilled` shows only the findings in the code.

## Find texts that no code uses

```sh
npx dizelint unused
```

Texts often stay behind when a screen is removed, and are then translated into every new language. Run this in the main folder of the project. It lists the texts of the original language that the code does not show, with file and line, and counts their translations. Nothing is changed.

The list has two parts. For texts that **the code used once**, the Git history shows the commit in which it stopped, so these were left behind. For the others **no use was found**, neither in the code nor in its history. A server or a database may ask for them, so look at these first. The end of the list names the places where that is possible, such as `$t(res.msg)`: a text from elsewhere has to pass through one of them. An Android app without `getIdentifier()` has no such place, so its unused texts count as left behind. The history has to be complete for this, with `fetch-depth: 0` in GitHub Actions.

- `dizelint unused --remove` takes the listed texts out of the original and out of every translation. The rest of each file stays as it is. Commit first and review the difference.
- `dizelint unused --remove --sure` takes out only the texts that were clearly left behind. `--sure` also shortens the list.
- `--keep "errors.*"`, or `"keep"` in the settings file, protects texts that a server or a database asks for.
- `--code FOLDER` reads other folders instead of the current one, for example when the server is a project of its own. Repeat it for each folder.
- `--strict` exits with 1 when there are unused texts, and `--format json` writes the list for other tools, with the commit as `lastUse`.

When in doubt, a text counts as used: when the code builds its key, when its key is written anywhere in quotes, or when a framework or a library reads it. Files with records, such as units with a name and a plural, are data and left out. If the code uses less than 40% of the texts, DizeLint stops, because the rest of the code is probably somewhere else. In an `.xcstrings` file a text goes with all of its languages. Places that cannot be edited safely are named, so that you can do it by hand.

## Find texts that are written in the code

```text
$ npx dizelint hardcoded
The language files have these already, under the key on the right:
  src/components/InviteUser.vue:7  "Invite User"  → users.invite_user

No language file has these:
  src/pages/Import.tsx:47  toast.error() "Failed to read the file."
```

People see these texts in one language, whatever they choose. The first list is quick to correct, because the text has a key and its translations already. Check that the key means the same in this place, as "Open" can be a button or a state.

It reads the text between tags, attributes such as `title`, `alt`, `label`, `placeholder` and `aria-label`, and messages such as `alert('…')` and `toast.error('…')`. It knows

- JavaScript, TypeScript, JSX, Vue, Svelte, Astro and Angular
- Laravel's Blade views, and messages such as `->with('success', '…')`
- Android: Kotlin with Compose, Java, and the XML files of layouts, menus and preferences
- Swift with SwiftUI, UIKit and AppKit. SwiftUI looks up `Text("Save")` by itself, so this counts only if no catalog has the key `Save`
- Flutter: `Text('…')` and arguments such as `labelText` and `tooltip`

A value inside a text is shown as `{…}`: `"Hello $name"` is listed as `Hello {…}`, and it has a key if a catalog has `Hello {name}`, `Hello %s` or the like.

### Use the key that is there

`dizelint hardcoded --fix` replaces a text with a call for its key:

```diff
-  <PasswordInput bind:value={password} placeholder="Password" />
+  <PasswordInput bind:value={password} placeholder={$t('password')} />
```

It copies the call from the same file, so it changes only files that translate other texts already, and only where that function is known. If several keys have the text, it chooses one only if they are the same in every language. In Android files it writes `@string/save` or `R.string.save`. In Flutter it knows `AppLocalizations.of(context)!.save`, `context.l10n.save`, `context.t.save` and `'save'.tr()`, needs a `context` in that place, and removes a `const` that no longer fits. In Swift it uses the keys of `Localizable`: `Text("save")` if the file writes keys like that, and `String(localized:)` or `NSLocalizedString` elsewhere. Everything else stays in the list: texts with a value inside, texts without a key, and `t` with a namespace of its own, as in `useTranslations('cart')`. Commit first and review the difference, because the same word can mean something else in another place.

### What is left out

- Names such as "GitHub", code, addresses, tests, samples and documentation are left out. So are packages in which nothing is translated. They are named at the end, and `--code FOLDER` reads them.
- A comment with `dizelint-ignore` in the same line or the line before hides a text. `--ignore "src/admin"` hides files.
- `--strict` exits with 1 when there are findings, and `--format json` writes the list for other tools.

To keep new ones out of a project that has some, add `"hardcoded"` to `only` in the settings file and run `dizelint accept` once. From then on the check and the GitHub Action report only new texts, as warnings, or as errors with `"strict": true`.

## Rename a key

```text
$ npx dizelint rename cart.title basket.title
cart.title is basket.title now, in 12 language files and 3 places in the code.
  src/Cart.tsx:14
  src/Header.tsx:52

Changed too, but not in a call that translates. Make sure that they mean this text:
  src/menu.ts:8

Not changed. Look at these, as they may ask for the old key:
  src/Steps.tsx:31
```

- The key changes in every language, together with its plural forms such as `cart.items_one`. A group such as `cart` works too.
- Quotes, comments and the order of the texts stay as they are. A key that moves to another group goes there with its text.
- In the code, it changes the whole key in quotes, and names such as `R.string.title`, `@string/title`, `l10n.title` and `Resources.Title`. A plain word such as `"title"` only changes in a call such as `t("title")`.
- Keys that the code builds, as in ``t(`cart.${name}`)``, are listed for you. If the group `cart` itself gets another name, they change too. Data files are only listed.
- Tests often name a key inside a longer text, as in `"Set to cart.title"` or `/cart\.title/`. These places are listed too.
- If a language file cannot be changed, nothing is written.
- Use `cart:title` or `cart.title` when `title` is in the file `cart`.
- `dizelint rename cart.title shop.heading` moves the text to the file `shop` beside it, in every language. This works with JSON, YAML, JavaScript, TypeScript and PHP files. The file `shop` has to be there in the original language.
- In an `.xcstrings` file, a key that is the English text itself cannot change, as people would read the new one.
- With i18next, `useTranslation("cart")` tells that `t("title")` means `cart:title`. If the text moves to `shop`, the call becomes `t("shop:heading")` and the page loads both files: `useTranslation(["cart", "shop"])`. `t("title", { ns: "cart" })` and `t: TFunction<"cart">` tell the file too. A component that gets `t` from others changes if all of them give it the same file. Otherwise the call is listed.
- With next-intl, `useTranslations("cart")` tells that `t("title")` means `cart.title`. If the text moves to the group `shop`, the page gets a second function, `const tShop = useTranslations("shop")`, and the call becomes `tShop("heading")`. If nothing else uses `t`, its group changes instead. A component that gets `t` from others, as in `<Head t={t} />` or `columns(t)`, changes too if all of them give it the same group. Otherwise its calls are listed. For `t(item.label)`, the name is listed where this file or a file beside it in the imports has it in quotes.
- `.po` files work if they have names such as `cart.title` in place of the original texts. Compile the `.mo` files and collect the `.pot` file again afterwards. In `.xliff` files, the `id` or `resname` changes, and `@@cart.title` in the templates of Angular.
- Findings in a baseline keep the old key, so run `dizelint accept` afterwards if the text has one.

Commit your work first, so that `git diff` shows only the new name.

## Fill in what is translated already

A new "Cancel" is often missing in one place and translated in another. This command uses the translation again:

```text
$ npx dizelint fill
de: 12 texts in 2 files
  "Cancel" → "Abbrechen"
  "Search" → "Suche"
  "Move up" → "Nach oben"
  …

Filled in 12 texts. Look at the changes before you commit, as a word can need another translation in another place.
```

- It works inside the project and per language, and asks no service.
- The original has to be exactly the same. If the project translates it in two ways, it stays open for a person.
- Left out are plural forms, fuzzy entries, `.po` entries with a context, and translations that have a finding themselves.
- `dizelint fill de fr` changes only these languages.

In tests with 60 open source projects, the filled-in text was the one that the project really has in 87% of the places. Many of the others were synonyms.

The browser page has the same under **Options**.

## Translate in Excel

For people who translate and do not work with these files:

```text
$ npx dizelint export tr
translations-tr.xlsx: 14 texts
```

The Excel file lists each missing and broken text with its original. A note tells which variables to keep, or for which numbers a plural form is. With `--outdated` it also has the translations whose original changed. The translator fills in the column "Translation" in Excel, Google Sheets or LibreOffice and sends the file back:

```text
$ npx dizelint import translations-tr.xlsx
  translations-tr.xlsx:6  /cart/total  Write {price} in place of {fiyat}
translations-tr.xlsx: 13 texts written to 3 files, 0 empty or unchanged, 1 refused
```

- Each text goes to its place in its file, in every format that DizeLint knows. A language file that does not exist yet is created.
- A text that would lose a variable is refused. So is one whose original changed since the export. The exit code is then 1.
- Empty rows are skipped, so a file can come back half done. Rows may be sorted and columns moved.
- Texts in `.stringsdict` files and those with several plurals are not in the Excel file. The command tells how many there are.

The browser page has the same under **Options**.

## Compare languages

```text
$ dizelint examples --format table
Language          Ready             Broken  Missing  Untranslated
Turkish (tr)      ███████░░░   77%       3        1             0
Azerbaijani (az)  ██████████  100%       0        0             0
```

**Ready** is the share of source messages that have a translation without errors that differs from the source, apart from names and short labels. `--format markdown` prints the same table for a pull request. The table always covers all rules, while `--only` and `--baseline` decide the exit code.

## Plural keys

Catalogs with one key per plural form (`day_one`, `day_other`, or nested `one` and `other`) follow the rules of the target language. Japanese does not need `day_one`, and a Russian `day_few` is compared with the source's `day_other`. A translation may write "one day" without `{{count}}` only where that form covers a single number. In Russian, `one` also means 21, so the variable must stay.

## Text left in the source language

`number` compares the numbers of a text and its translation. `65,535` and `65 535`, `6 p.m.` and `18:00`, `60 minutes` and `1 hour` or `90` and `۹۰` count as equal. A number that is only missing is not reported, because it may be written as a word. Plural forms, ICU messages and texts with an example ("e.g. 8080") are left out. If a difference is intended, add it to the [known findings](#set-up-a-project) with `accept`.

`opposite` looks for texts in one file that differ only in a word and its opposite, such as "enabled" and "disabled" or "before" and "after". Both are reported, because either can be the wrong one. It needs English originals. "Download" and "upload" are left out, because some languages have one word for both.

`foreign` compares alphabets, not words, so it does not see a Spanish word in a French text. Letters that are common in the file, or that the original has too, are fine. So are single letters such as `μ`, and names of languages. Files with fewer than five translated texts are not looked at.

`untranslated` reports a translation that equals its source when it contains at least two ordinary lowercase words, such as "Forgot your password?". Names and short labels such as "Email", "QR Code" or "Save changes" can be the same on purpose and are not reported. The rule needs to know both languages and skips variants of one language, such as `en` and `en-GB`.

The language comes from the file name or its folder, for example `tr.json`, `messages.az.json` or `locales/pt_BR/common.json`. Set `--locale` when the path does not say it.

## Keep settings in a file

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

## Introduce checks to a project with existing issues

Save a report once. This first command still exits with 1 when it finds errors.

```sh
dizelint en.json tr.json az.json --format json > accepted.json
dizelint en.json tr.json az.json --baseline accepted.json --format github
```

Keep the same relative file names. Baseline matching uses the file pair, JSON Pointer, rule, types and token differences. Moving a line is harmless. A different missing variable is reported. Periodically regenerate and review the full baseline to retire fixed entries. Do not regenerate it in the same job that checks changes.

## Use as a library

```js
import { check } from './lib/check.js';

const result = check('{"greeting":"Hi {name}"}', '{"greeting":"Selam {ad}"}');
console.log(result.issues[0].suggestion); // Selam {name}
```

Pass `{ format: 'arb' }`, `{ format: 'js' }`, `{ format: 'php' }`, `{ format: 'strings' }`, `{ format: 'stringsdict' }`, `{ format: 'xcstrings' }` (the same text twice, with a `locale`), `{ format: 'po' }`, `{ format: 'xliff' }` (the same text twice too), `{ format: 'properties' }`, `{ format: 'resx' }`, `{ format: 'xml' }` or `{ format: 'yaml' }` as the third argument for other files. Inputs are UTF-8 JSON or ARB objects, PHP arrays, Apple strings, Android resources or YAML mappings, nested up to 100 levels. Each issue includes a typed path, a JSON Pointer and one-based line numbers. The checked count tracks source leaves, counting a type mismatch once and skipping that subtree. Extra subtrees yield one warning each.

## Scope and trade-offs

- **Auto** selects ICU when either side contains a typed ICU argument. Otherwise **simple** recognizes common brace forms, including `{{name}}`, `{0}` and `{name}`, a subset of printf slots such as `%s`, `%d` and `%2$s`, Go's `%[2]s` and `%v`, Python's `%(name)s` and formatted .NET slots such as `{0:N2}` (the format itself may change). A percentage followed by a suffix, as in Turkish `%50si`, is left alone. It checks repeated variables and allows named arguments to move. Literal code examples may need manual review.
- **ICU** uses FormatJS and compares argument names and types, select labels, plural offsets and exact-number branches. It allows language-specific plural categories. The comparison is across the whole message. It does not validate each branch separately, number styles or the placement of `#`.
- The checker does not judge meaning or translate text. Tags are compared by name, without their attributes. Check suggested replacements in the application. Only simple tokens with one clear replacement receive suggestions.
