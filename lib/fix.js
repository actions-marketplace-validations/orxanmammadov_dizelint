import { check, placeOf } from './check.js';
import { edit } from './edit.js';
import { writeStringCatalog } from './xcstrings.js';

/**
 * Apply suggestions, which replace unknown variables with the missing ones they stand for.
 * "wanted" picks the findings that may be corrected.
 */
export function fixAll(source, text, options, wanted = issues => issues) {
  const suggested = result => wanted(result.issues).filter(issue => issue.suggestion !== undefined);
  let result = check(source, text, options), count = 0;
  const format = options.targetFormat ?? options.format ?? 'json';
  if (['json', 'arb', 'xcstrings'].includes(format)) {
    for (const issue of suggested(result)) {
      text = format === 'xcstrings' ? writeStringCatalog(text, options.locale, issue.path, issue.suggestion) : edit(text, issue.path, issue.suggestion);
      count++;
    }
    return { text, count };
  }
  // Replace the variable inside the literal, so quotes, escapes and layout stay as they are.
  const skipped = new Set();
  for (;;) {
    const issue = suggested(result).find(item => !skipped.has(item.pointer));
    if (!issue) return { text, count };
    skipped.add(issue.pointer);
    const place = placeOf(issue);
    if (!place) continue;
    const [start, end] = place, literal = text.slice(start, end);
    // A variable written twice, or with escapes, needs a person.
    if (issue.unexpected.some(wrong => literal.split(wrong).length !== 2)) continue;
    const right = issue.unexpected.reduce((part, wrong, i) => part.replace(wrong, () => issue.missing[i]), literal);
    const changed = text.slice(0, start) + right + text.slice(end);
    let after;
    try { after = check(source, changed, options); } catch { continue; }
    // One text can serve several keys. Keep the change only if it is right for all of them.
    const left = after.issues.filter(item => item.severity === 'error').length;
    const before = result.issues.filter(item => item.severity === 'error').length;
    if (left >= before || after.issues.some(item => item.pointer === issue.pointer && item.code === 'placeholder')) continue;
    count += before - left;
    [text, result] = [changed, after];
  }
}
