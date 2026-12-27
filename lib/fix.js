import { check, placeOf } from './check.js';
import { edit } from './edit.js';

/**
 * Apply suggestions, which replace the only unknown variable with the only missing one.
 * "wanted" picks the findings that may be corrected.
 */
export function fixAll(source, text, options, wanted = issues => issues) {
  const suggested = result => wanted(result.issues).filter(issue => issue.suggestion !== undefined);
  let result = check(source, text, options), count = 0;
  if (['json', 'arb'].includes(options.targetFormat ?? options.format ?? 'json')) {
    for (const issue of suggested(result)) {
      text = edit(text, issue.path, issue.suggestion);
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
    const [start, end] = place, literal = text.slice(start, end), [wrong] = issue.unexpected;
    // A variable written twice, or with escapes, needs a person.
    if (literal.split(wrong).length !== 2) continue;
    const changed = text.slice(0, start) + literal.replace(wrong, () => issue.missing[0]) + text.slice(end);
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
