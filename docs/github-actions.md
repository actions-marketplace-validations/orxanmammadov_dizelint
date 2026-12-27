[← DizeLint](../README.md)

# GitHub Actions

The quickest way is `dizelint init`, see [Set up a project](command-line.md#set-up-a-project). The rest of this page is for a workflow of your own.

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
      - uses: orxanmammadov/dizelint@v0.34.0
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

## Spot text left in the original language

A translated plural can preserve its variables and still show **all 5 koltuk**. The new action and standalone reviewer compare words next to `#` and multi-word fragments within the same ICU case. The warning points to the key and branch. Review it with a speaker of the language. Product names and shared vocabulary can be intentional. Set `copied: 'false'` to disable these warnings.

Run the same check locally with Node.js 20+ and the bundled [review.cjs](../review.cjs). Use paths relative to your project root, one argument per file, or a single folder.

```sh
node review.cjs examples/en.json examples/az.json
node review.cjs examples
```

This reviewer does not need an npm install. The branch heuristic cannot identify every untranslated word or validate meaning.
