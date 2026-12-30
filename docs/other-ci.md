[← DizeLint](../README.md)

# GitLab, pre-commit and other CI

Run `npx dizelint init` once and commit the settings. Problems that you already have are then known, and only new ones fail the check.

## GitLab

`init` prints this job for a project on GitLab. Add it to `.gitlab-ci.yml`:

```yaml
translations:
  image: node:22
  rules:
    - if: $CI_PIPELINE_SOURCE == 'merge_request_event'
  script:
    - npx --yes dizelint@0.37.0 --format gitlab > gl-code-quality-report.json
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
    rev: v0.37.0
    hooks:
      - id: dizelint
```

It runs when a commit changes a file that can hold translations, and checks the folders from `dizelint.config.json`. Pass options with `args`, as in `args: [--strict]`.

With [husky](https://typicode.github.io/husky/), put `npx dizelint` into `.husky/pre-commit`.

## Other systems

`npx dizelint` ends with exit code 1 if something is broken and with 2 if it cannot read the files. `--format json` writes all findings for your own scripts.
