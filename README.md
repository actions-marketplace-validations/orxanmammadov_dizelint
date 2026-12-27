# DizeLint

[![npm version](https://img.shields.io/npm/v/dizelint?color=1f6feb)](https://www.npmjs.com/package/dizelint)
[![CI](https://img.shields.io/github/actions/workflow/status/orxanmammadov/dizelint/ci.yml?branch=main&label=CI)](https://github.com/orxanmammadov/dizelint/actions/workflows/ci.yml)
[![Node.js 20+](https://img.shields.io/node/v/dizelint)](https://nodejs.org)
[![MIT license](https://img.shields.io/npm/l/dizelint)](https://github.com/orxanmammadov/dizelint/blob/main/LICENSE)

A linter for translation files. It finds broken variables, outdated texts and missing plural forms in web, mobile and server projects, on the command line, in GitHub Actions and [in the browser](https://orxanmammadov.github.io/dizelint/).

[![npx dizelint reports 201 broken translations in Uptime Kuma, such as {date} written as {data} in Italian](https://raw.githubusercontent.com/orxanmammadov/dizelint/main/docs/terminal.png)](https://orxanmammadov.github.io/dizelint/)

<sub>Real findings in <a href="https://github.com/louislam/uptime-kuma">Uptime Kuma</a>, shortened.</sub>

## Quick start

Run it in the folder of a project. It finds the translations by itself and changes nothing.

```sh
npx dizelint
```

To check every pull request, let it write the settings and the workflow:

```sh
npx dizelint init
```

Existing problems are recorded once, so only new ones fail the check.

## GitHub Action

`init` writes a workflow for you. To write your own, name the folder of the translations:

```yaml
name: Translations
on: pull_request
permissions:
  contents: read
jobs:
  translations:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: orxanmammadov/dizelint@v0
        with:
          directory: src/locales
```

Findings appear as annotations on the pull request and in the summary of the run. [All inputs](https://github.com/orxanmammadov/dizelint/blob/main/docs/github-actions.md)

It also runs in [GitLab CI and as a pre-commit hook](https://github.com/orxanmammadov/dizelint/blob/main/docs/other-ci.md).

## What it checks

| Check | Example |
| --- | --- |
| Variables | `Hi {name}` was translated as `Selam {ad}`, so users see `{ad}` |
| Numbers | "At least 8 characters" became "at least 6" in one language |
| Opposites | "Hotkeys enabled" and "Hotkeys disabled" have the same translation |
| Another language | A Korean word in a Japanese text, which translation programs leave behind |
| Links | `[here] (https://…)`, which is no link any more because of the space |
| Message syntax | An ICU plural or a tag that is never closed |
| Plural forms | Polish needs `few` and `many`, which English does not have |
| Missing texts | Keys that a language lacks, or that are still in English |
| Outdated texts | The original changed after it was translated, according to the Git history |
| Use in code | `t('cart.titel')` has no text, or the code never passes `{name}` |
| Unused texts | No code shows the text, but it is still translated into every language |
| Texts in the code | `<button>Save</button>` stays English, although `common.save` is translated |

## Commands

| Command | What it does |
| --- | --- |
| `dizelint` | Check the project and show what is broken |
| `dizelint init` | Set up the check for pull requests |
| `dizelint accept` | Record the current findings as known |
| `dizelint --fix` | Restore renamed variables |
| `dizelint --only outdated` | List translations that are older than their original |
| `dizelint unused` | List texts that no code uses. `--remove` deletes them in every language |
| `dizelint rename cart.title basket.title` | Rename a key in every language and in the code |
| `dizelint fill` | Translate missing texts that the project has translated in another place |
| `dizelint export` | Write the texts that need a translator to an Excel file per language. `dizelint import` puts them back |
| `dizelint hardcoded` | List texts that are written in the code. `--fix` uses the key they already have |

[All options and the settings file](https://github.com/orxanmammadov/dizelint/blob/main/docs/command-line.md)

## Supported formats

| Platform | Files |
| --- | --- |
| Web | JSON for i18next, vue-i18n, next-intl and others, JavaScript and TypeScript modules |
| Android | `strings.xml` |
| Apple | `.strings`, `.stringsdict`, `.xcstrings` |
| Flutter | `.arb` |
| Server | Laravel PHP files, YAML for Rails and Symfony, Java `.properties`, .NET `.resx` |
| gettext and XLIFF | `.po` for Django, WordPress and others, `.xlf` for Angular and Symfony |

[Details for each format](https://github.com/orxanmammadov/dizelint/blob/main/docs/formats.md)

## Privacy and limits

DizeLint never runs the code of a project and sends no texts anywhere. It checks variables, structure and history. It does not judge how good a translation is.

## Documentation

- [Command line and settings](https://github.com/orxanmammadov/dizelint/blob/main/docs/command-line.md)
- [GitHub Actions](https://github.com/orxanmammadov/dizelint/blob/main/docs/github-actions.md)
- [GitLab, pre-commit and other CI](https://github.com/orxanmammadov/dizelint/blob/main/docs/other-ci.md)
- [Outdated translations](https://github.com/orxanmammadov/dizelint/blob/main/docs/outdated.md)
- [The browser version](https://github.com/orxanmammadov/dizelint/blob/main/docs/page.md)
- [Türkçe](https://github.com/orxanmammadov/dizelint/blob/main/docs/tr.md)

Report wrong findings and ideas in the [issues](https://github.com/orxanmammadov/dizelint/issues). Pull requests are welcome, see [Contributing](https://github.com/orxanmammadov/dizelint/blob/main/CONTRIBUTING.md).

## License

[MIT](https://github.com/orxanmammadov/dizelint/blob/main/LICENSE). Third-party notices are in [THIRD_PARTY.txt](https://github.com/orxanmammadov/dizelint/blob/main/THIRD_PARTY.txt).
