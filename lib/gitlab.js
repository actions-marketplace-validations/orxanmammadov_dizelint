import { createHash } from 'node:crypto';
import { identity } from './baseline.js';

/** The findings as GitLab's "Code Quality" report, which shows them in the merge request. "describe" words an issue. */
export function toGitLab(reports, describe, strict = false) {
  const seen = new Map();
  return reports.flatMap(({ source, target, locale, issues }) => issues.map(issue => {
    // A file that a language lacks has no place to point to.
    const own = issue.side === 'source' || issue.absent, id = identity(source, target, issue, locale), again = seen.get(id) ?? 0;
    seen.set(id, again + 1);
    return {
      description: (locale ? locale + ': ' : '') + (issue.path?.length ? issue.path.join('.') + ' — ' : '') + describe(issue),
      check_name: issue.code,
      // GitLab compares these to tell new findings from old ones, also when lines move.
      fingerprint: createHash('sha256').update(id + (again || '')).digest('hex'),
      severity: strict || issue.severity === 'error' ? 'major' : 'minor',
      location: { path: (own ? source : target).replaceAll('\\', '/').replace(/^\.\//, ''), lines: { begin: (own ? issue.sourceLine : issue.line) || 1 } }
    };
  }));
}

/** A job that checks every merge request. */
export const gitlabJob = version => [
  'translations:',
  '  image: node:22',
  '  rules:',
  "    - if: $CI_PIPELINE_SOURCE == 'merge_request_event'",
  '  script:',
  '    - npx --yes dizelint@' + version + ' --format gitlab > gl-code-quality-report.json',
  '  artifacts:',
  '    when: always',
  '    reports:',
  '      codequality: gl-code-quality-report.json'
].join('\n');
