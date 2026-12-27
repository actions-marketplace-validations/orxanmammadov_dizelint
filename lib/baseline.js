import { rules } from './check.js';

// Line numbers move when an unrelated key is added. Keep the actual token
// delta in the identity so a changed mismatch still reaches the reviewer.
export function identity(source, target, issue, locale) {
  // A problem of the source is the same one for every language.
  const place = issue.side === 'source' ? [] : [target, ...(source === target ? [locale] : [])];
  return JSON.stringify([source, ...place, issue.pointer, issue.code, issue.side,
    issue.detail, issue.sourceType, issue.targetType, issue.syntax,
    issue.missing?.slice().sort(), issue.unexpected?.slice().sort(), ...(issue.code === 'outdated' ? [issue.after] : [])]);
}

/** The findings of an earlier JSON report. */
export function baseline(text) {
  const reports = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!Array.isArray(reports)) throw new Error('Expected an array of DizeLint reports');
  const seen = new Set();
  for (const { source, target, locale, issues } of reports) {
    if (typeof source !== 'string' || typeof target !== 'string' || !Array.isArray(issues))
      throw new Error('Invalid baseline report');
    for (const issue of issues) {
      if (!rules.includes(issue.code) || typeof issue.pointer !== 'string') throw new Error('Invalid baseline finding');
      seen.add(identity(source, target, issue, locale));
    }
  }
  return seen;
}
