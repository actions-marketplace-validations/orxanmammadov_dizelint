# DizeLint

[![npm](https://img.shields.io/npm/v/dizelint)](https://www.npmjs.com/package/dizelint) [![Checks](https://github.com/orxanmammadov/dizelint/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/orxanmammadov/dizelint/actions) [![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Finds the translations that are broken in your app, before your users do.** No account, no upload, no configuration.

[**Try it in your browser**](https://orxanmammadov.github.io/dizelint/) · [npm](https://www.npmjs.com/package/dizelint) · [GitHub Marketplace](https://github.com/marketplace/actions/dizelint-locale-review) · [Türkçe](README.tr.md)

[![The start page of DizeLint with the three kinds of problems it finds](preview.png)](https://orxanmammadov.github.io/dizelint/)

## Start

Run this in the folder of your project. It needs Node.js 20 or newer, finds the texts by itself and changes nothing.

```sh
npx dizelint
```

This is the real output for [Uptime Kuma](https://github.com/louislam/uptime-kuma), shortened:

```text
DizeLint · 79 languages, compared with src/lang/en.json

201 broken translations. The app may show a wrong text or an error there.

  src/lang/bn.json:1047  {documentation} is missing  (this text is broken in 10 more languages)
    original  How to get the Trigger ID and API Keys is explained in the {documentation}
    Bangla    ট্রিগার আইডি এবং এপিআই কী কীভাবে পাবেন তা {ডকুমেন্টেশন}-এ ব্যাখ্যা করা হয়েছে
```

No Node.js? [Open the page](https://orxanmammadov.github.io/dizelint/) and enter the address of a GitHub project, or open a folder. Your own files stay on your device.

## Check every pull request

```sh
npx dizelint init
```

This writes the settings and a GitHub workflow. Problems that you already have are noted once, so **only new ones fail the check**. Missing translations never do. Commit the files, and you are done. [What exactly it writes](docs/command-line.md#set-up-a-project)

## What it finds

| Problem | Example |
| --- | --- |
| **Broken variables** | `Hi {name}` became `Selam {ad}`, so people see “{ad}” instead of their name |
| **Outdated translations** | The English text now warns that data is deleted, and 11 languages still have the old text. [How it works](docs/outdated.md) |
| **Broken messages** | A plural or a tag that is not closed, so the app shows an error or nothing |
| **Missing texts and forms** | Keys that a language lacks, or the Polish plural form that English does not have |
| **Mistakes in the code** | `t('cart.titel')` asks for a key that does not exist, or the text needs `{name}` and the code never hands it over. `init` turns this on. [Details](docs/command-line.md#find-keys-that-the-source-lacks) |

**Texts that no code uses** are translated for nobody. `npx dizelint unused` lists them, and `--remove` takes them out of every language. [How it decides](docs/command-line.md#find-texts-that-no-code-uses)

It can also [correct renamed variables](docs/command-line.md#correct-renamed-variables) and [remove unused keys](docs/command-line.md#remove-unknown-keys).

## Works with

JSON (i18next, vue-i18n, next-intl and others), JavaScript and TypeScript, Flutter `.arb`, Android `strings.xml`, Apple `.strings`, `.stringsdict` and `.xcstrings`, Laravel PHP, and YAML for Rails and Symfony. [Details for each type](docs/formats.md)

## Good to know

- DizeLint compares variables, structure and history. It does not judge whether a translation is good.
- It never runs the code of your project and does not send your texts anywhere. The page uses the network only when you open a GitHub project.
- A wrong finding? `dizelint accept` adds it to the known ones. Please also [tell me about it](https://github.com/orxanmammadov/dizelint/issues).

## More

[Command line](docs/command-line.md) · [Outdated translations](docs/outdated.md) · [GitHub Actions](docs/github-actions.md) · [The page](docs/page.md) · [File types](docs/formats.md) · [Contributing](CONTRIBUTING.md)

[MIT](LICENSE) · [Third-party notices and font licenses](THIRD_PARTY.txt)
