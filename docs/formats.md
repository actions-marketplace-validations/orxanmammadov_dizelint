[← DizeLint](../README.md)

# File types

JSON needs no explanation. These are the rules for the others.

## JavaScript and TypeScript files

Files such as `locales/en.ts` that contain `export default { … }`, `module.exports = { … }` or a single exported object are read as data. DizeLint never runs them. Types, comments, constants from the same file, spreads, joined strings and `defineX({ … })` are understood. A value that needs JavaScript to compute, such as a function, an import or a template with `${…}`, only has to exist. If an object spreads something from another file, its missing and extra keys are not reported.

## PHP language files

Files such as `lang/en/auth.php` that contain `return [ … ];` are read as data. DizeLint never runs PHP. Strings, joined strings, numbers and nested arrays are understood. A value that needs PHP to compute, such as `env('NAME')`, only has to exist.

Laravel's `:name` variables are compared without regard to case, order or repetition, because `:name`, `:Name` and `:NAME` print the same value. Suffixes such as `:nameın` keep working in Laravel and are accepted. Use `--syntax laravel` for Laravel's JSON files, where a colon could otherwise be plain text.

## Flutter ARB files

Files ending in `.arb` work everywhere, including the browser page and `--fix`.

- Keys that start with `@`, such as `@title`, describe a message and are not compared.
- A `@@locale` that contradicts the file name is an error, because Flutter refuses to build with it.

In `.arb` and all other ICU messages, a language may use only the plural branches it needs. `{n, plural, =1 {one day} other {# days}}` may become `{n} gün`, but dropping the printed number is an error.

## JSON files of slang

The Flutter package slang writes settings behind a key, as in `days(plural, param=n)`. DizeLint knows them, leaves out the notes under keys such as `@days` and the files `_missing_translations*.json` and `_unused_translations*.json`, and finds `t.days(n: 3)` in the code.

In slang and vue-i18n, `@:general.off` prints the text of another key. A translation may write its own text there, but a translated `@:` is an error.

## Android resources

`values/strings.xml` is compared with `values-tr/strings.xml`, `values-pt-rBR/strings.xml` or `values-b+sr+Latn/strings.xml`, in every module of a project. The `values` folder is taken as English. Set `--source-language` if it is not.

- `<string>`, `<plurals>` and `<string-array>` are checked. Other resources, `translatable="false"` and folders such as `values-night` are left out.
- Variables such as `%1$s` and `%,d` may move and repeat. `{{Name}}` is plain text. A plural form for a single number may leave the number out.
- Android shows the `values` text when a translation is missing. Use `--only placeholder,type,blank,plural,tag` to look for broken translations first.

## Apple .strings, .stringsdict and .xcstrings files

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

## gettext .po files

Each `.po` file holds the original texts and one translation, so it is checked on its own: `dizelint locale` or `dizelint tr.po`. The language comes from the path, such as `locale/tr/LC_MESSAGES/django.po` or `plugin-tr_TR.po`, or from `Language` at the top of the file.

- Variables such as `%s`, `%(name)s` and `{name}` must stay. So must a line break at the start or the end, because `msgfmt --check` refuses the file otherwise.
- Each plural form is compared with `msgid_plural`. A form for a few numbers may leave the number out. The Russian form of 1 is also the one of 21, so it needs the number. The rule comes from `Plural-Forms`.
- A `fuzzy` translation counts as missing, because gettext leaves it out. A correction removes the mark.
- If the originals are only names, such as `cart.title`, the texts come from the `.po` file of the source language.

## XLIFF files

XLIFF 1.2 and 2.0 (`.xlf`, `.xliff`), as Angular, Symfony and Xcode write them. Like `.po` files, they are checked on their own.

- Elements inside a text are shown as variables and tags: `<x id="INTERPOLATION"/>` as `{INTERPOLATION}`. A correction writes the element again.
- A target marked as `new`, `needs-translation` or `initial` counts as missing if it still equals the source.

## Java .properties and .NET .resx files

`messages.properties` is compared with `messages_tr.properties`, and `Resources.resx` with `Resources.tr.resx`. The file without a language is taken as English. Set `--source-language` if it is not.

- `{0,number}` and `{0,choice,…}` count as `{0}`.
- Java's MessageFormat prints everything after a single apostrophe as it is: `L'article {0}` shows `Larticle {0}`. This is reported if the file writes `''` in other texts, and `--fix` doubles the apostrophe.
- `unused` and `rename` find `"%cart.title"` in the `.fxml` files of JavaFX.
- Files in Latin-1 stay in Latin-1. New texts get escapes such as `\u011f` where the file has them.
- In `.resx` files only texts are read, not images or the layout of windows.

The code is not searched for the texts of `.po` and XLIFF files, because their own tools collect them from it. `--outdated` leaves them out too.

## YAML files

Files ending in `.yml` or `.yaml` are read as Rails, Symfony, vue-i18n and similar catalogs.

- A language at the top, as in Rails (`tr:`), is not part of the keys. A Turkish file that still starts with `en:` is an error, because Rails would ignore its messages.
- `config/locales/en.yml` can have its translations in a folder beside it, such as `config/locales/crowdin/de.yml`.
- The next lines of a quoted text may start in the column of their key, as Ruby allows.
- `unused` knows the views of Rails, `t(:title, scope: …)` and the subjects of mailers.
- One text may stand in for a nested `one` and `other`, and the reverse. Each text must keep the variables.
- `%{name}` and `%name%` are variables. Symfony choices such as `{0} None|{1} One|]1,Inf[ %count%` may differ in number.
- Values are compared as text, so `yes` and `'yes'` are the same. A key without a value is a blank translation. Aliases and merge keys work.
- Date formats such as `%d %B %Y` may differ.
