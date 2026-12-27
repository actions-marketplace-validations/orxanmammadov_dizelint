[← DizeLint](../README.md)

# Find outdated translations

Someone rewords an English text, and every other language keeps the old meaning. No key is missing, so nothing warns you. DizeLint finds these texts in the Git history. It needs no account, no lock file and no setup, and it also finds changes from before you started to use it.

```text
$ dizelint src/lang --only outdated
DizeLint · outdated · 25 source texts changed after they were translated
  src/lang/en.json:717  /clearAllEventsMsg  2026-04-20
    was  Are you sure want to delete all events?
    now  Are you sure you want to delete all events for all monitors? This permanently removes associated mes…
    11 languages: bar, bn, da-DK, de-CH, de-DE, fa, hu, id-ID, ko-KR, vls, zh-TW
```

This is real output for [Uptime Kuma](https://github.com/louislam/uptime-kuma) from December 2026. In the browser, [open a GitHub project](page.md#check-a-github-project), and choose **Find them** under **Outdated translations** to see both versions of the text with their differences.

For each translation, DizeLint looks up when its line last changed, reads what the source said at that time and compares it with today. Changes to punctuation, case, variables, tags, articles or a single letter are left out, and so are common English paraphrases such as “do you want to” and “would you like to”. DizeLint does not understand the meaning, so findings are warnings and some translations will still fit.

- `--outdated` adds the check to the other rules, `--only outdated` runs it alone. It works for every file type except `.stringsdict` sentences.
- `--since main` limits it to source texts that changed after that branch or commit.
- To accept what still fits, save a report with `--format json` and pass it as [`--baseline`](command-line.md#introduce-checks-to-a-project-with-existing-issues). A text returns when its source changes again.
- A correction of the variables or a new line order can hide an older change. Renamed files are followed, renamed keys are not.
- The page compares all languages and all source files with the whole history, also under earlier names. GitHub allows 60 requests an hour without an account. If they run out, the page keeps what it has and goes on later. For a folder with more than three source files it reads the shared history, where it can miss a text that was changed and then changed back.

In a pull request, the action names the languages that still have the old text. It only looks at source texts that the pull request changes. It needs the whole history:

```yaml
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          persist-credentials: false
          fetch-depth: 0
      - uses: orxanmammadov/dizelint@v0.31.0
        with:
          directory: locales
          outdated: 'true'
```

`"outdated": true` in the settings file does the same for every run.

## Leave out changes that mean the same

DizeLint compares words, not meaning. A language model can go through the changes and hide those where the translation still fits:

```sh
dizelint src/lang --only outdated --judge "ollama run llama3.2"
```

`--judge` runs any program that reads a question from its standard input and prints lines such as `1: same`. Each change is asked about once, not once per language. Hidden texts are listed on standard error, and a text without an answer stays in the list. Whether the texts leave your computer depends on the program you choose.

On the page, **Ask an AI about the meaning** gives you the question to copy into the AI that you use, and a field for its answer. Models make mistakes, so the page can bring hidden texts back.
