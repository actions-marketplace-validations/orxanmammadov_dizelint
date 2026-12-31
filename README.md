# DizeLint

[![npm version](https://img.shields.io/npm/v/dizelint?color=1f6feb)](https://www.npmjs.com/package/dizelint)
[![CI](https://img.shields.io/github/actions/workflow/status/orxanmammadov/dizelint/ci.yml?branch=main&label=CI)](https://github.com/orxanmammadov/dizelint/actions/workflows/ci.yml)
[![Node.js 20+](https://img.shields.io/node/v/dizelint)](https://nodejs.org)
[![MIT license](https://img.shields.io/npm/l/dizelint)](https://github.com/orxanmammadov/dizelint/blob/main/LICENSE)

**Find the broken translations in your app before your users do.**

A translator writes `Selam {ad}` for `Hi {name}`, and people see `{ad}` on the screen. DizeLint checks every language of a project for mistakes like this, on the command line, in pull requests or [in the browser](https://orxanmammadov.github.io/dizelint/).

[![npx dizelint reports 201 broken translations in Uptime Kuma, such as {date} written as {data} in Italian](https://raw.githubusercontent.com/orxanmammadov/dizelint/main/docs/terminal.png)](https://orxanmammadov.github.io/dizelint/)

<sub>Real findings in <a href="https://github.com/louislam/uptime-kuma">Uptime Kuma</a>, shortened.</sub>

## Quick start

```sh
npx dizelint
```

Run it in the folder of a project. It needs no settings, finds the translations by itself and changes nothing.

To check every pull request:

```sh
npx dizelint init
```

This writes a GitHub workflow and notes the problems that you already have, so only new ones fail the check.

To see only the problems that your own branch brings in, without any settings:

```sh
npx dizelint --against main
```

## What it finds

| | Original | Translation |
| --- | --- | --- |
| Broken variable | `Hi {name}` | `Selam {ad}` |
| Wrong number | At least 8 characters | En az 6 karakter |
| Same text for opposites | Hotkeys enabled / disabled | Kısayollar açık / açık |
| Broken link | `[here](https://…)` | `[burada] (https://…)` |
| Outdated text | Delete all? This is permanent. | Hepsi silinsin mi? |

It also finds broken ICU messages, missing plural forms and missing texts. With the code of the project, it finds keys that do not exist and texts that nobody uses. [All checks](https://github.com/orxanmammadov/dizelint/blob/main/docs/command-line.md#check-a-whole-folder)

## GitHub Action

`init` writes this for you. To write it yourself, name the folder of the translations:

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

## More commands

| Command | What it does |
| --- | --- |
| `dizelint --fix` | Restore renamed variables |
| `dizelint unused` | List texts that no code uses |
| `dizelint hardcoded` | List texts that are written in the code |
| `dizelint rename cart.title basket.title` | Rename a key in every language and in the code |
| `dizelint export` | Write the texts that need a translator to Excel files. `dizelint import` puts them back |

[All commands, options and the settings file](https://github.com/orxanmammadov/dizelint/blob/main/docs/command-line.md)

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
