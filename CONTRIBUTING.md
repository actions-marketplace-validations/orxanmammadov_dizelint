# Contributing to DizeLint

A useful contribution starts with an example that somebody can reproduce.

- **False positive or missed issue** — open an issue with two small JSON objects, the message format, the actual result and what you expected. Replace real names, URLs and credentials with invented values.
- **Localization** — compare `web/en.json` and `web/tr.json`. Explain any change that depends on a language convention and include an example. For a new interface language, discuss the language picker and review process first.
- **Parser change** — add a failing case in `test/check.test.js` and a nearby case that should stay valid. For CLI changes, include the expected output and exit code.
- **Interface change** — try the offline file at desktop and phone widths. Verify keyboard navigation, both UI languages, invalid input, undo and the downloaded JSON.

## Local checks

Use Node.js 20+ and run these commands from the repository root.

```sh
npm ci
npm test
node bin/dizelint.js web/en.json web/tr.json --strict
npm run build
```

Include the generated `index.html` and `THIRD_PARTY.txt` if they change. Keep each pull request focused on one user problem. Explain how you checked the result. Do not submit other projects' private catalogs.
