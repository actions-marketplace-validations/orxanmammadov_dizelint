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

## Android resources

`values/strings.xml` is compared with `values-tr/strings.xml`, `values-pt-rBR/strings.xml` or `values-b+sr+Latn/strings.xml`, in every module of a project. The `values` folder is taken as English. Set `--source-language` if it is not.

- `<string>`, `<plurals>` and `<string-array>` are checked. Other resources, `translatable="false"` and folders such as `values-night` are left out.
- Variables such as `%1$s` and `%,d` may move and repeat. A plural form for a single number may leave the number out.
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

## YAML files

Files ending in `.yml` or `.yaml` are read as Rails, Symfony, vue-i18n and similar catalogs.

- A language at the top, as in Rails (`tr:`), is not part of the keys. A Turkish file that still starts with `en:` is an error, because Rails would ignore its messages.
- One text may stand in for a nested `one` and `other`, and the reverse. Each text must keep the variables.
- `%{name}` and `%name%` are variables. Symfony choices such as `{0} None|{1} One|]1,Inf[ %count%` may differ in number.
- Values are compared as text, so `yes` and `'yes'` are the same. A key without a value is a blank translation. Aliases and merge keys work.
- Date formats such as `%d %B %Y` may differ.
