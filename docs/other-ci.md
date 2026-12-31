[← DizeLint](../README.md)

# GitLab, pre-commit and other CI

Run `npx dizelint init` once and commit the settings. Problems that you already have are then known, and only new ones fail the check.

## Without settings

This line in any CI fails only for problems that the pull request brings in. Nothing has to be committed for it, but the job needs the whole Git history.

```sh
npx --yes dizelint@0.44.1 --against origin/main
```

`--format github` prints annotations for GitHub, so it also fits into a script that runs your other linters. See [Only new problems](command-line.md#only-new-problems).

## GitLab

`init` prints this job for a project on GitLab. Add it to `.gitlab-ci.yml`:

```yaml
translations:
  image: node:22
  rules:
    - if: $CI_PIPELINE_SOURCE == 'merge_request_event'
  script:
    - npx --yes dizelint@0.44.1 --format gitlab > gl-code-quality-report.json
  artifacts:
    when: always
    reports:
      codequality: gl-code-quality-report.json
```

`--format gitlab` writes a [Code Quality report](https://docs.gitlab.com/ci/testing/code_quality/), so the findings appear in the merge request. Broken texts have the severity `major`, everything else `minor`.

## pre-commit

For the [pre-commit](https://pre-commit.com) framework, add this to `.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/orxanmammadov/dizelint
    rev: v0.44.1
    hooks:
      - id: dizelint
```

It runs when a commit changes a file that can hold translations, and checks the folders from `dizelint.config.json`. Pass options with `args`, as in `args: [--strict]`. With `args: [--against, HEAD]` it needs no settings and stops only commits that bring in a new problem.

With [husky](https://typicode.github.io/husky/), put `npx dizelint --against HEAD` into `.husky/pre-commit`.

## Other systems

`npx dizelint` ends with exit code 1 if something is broken and with 2 if it cannot read the files. `--format json` writes all findings for your own scripts.
