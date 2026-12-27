import { readPair } from './check.js';
import { rowsFor } from './exchange.js';

// Finds missing texts whose original has a translation in another place of the project.
const plural = /(?:^|[._-])(?:zero|one|two|few|many|other)$/;

// The same English words can be another plural form, and a gettext context says that they mean something else.
const usable = (path, value, format) => typeof value === 'string' && /\p{L}/u.test(value) && !plural.test(path.at(-1)) && !(format === 'po' && path[0] !== value);

/**
 * The missing texts of one language that need no translator, as rows for applyRows.
 * "files" are { source, target, sourceText, targetText, options, issues } of this language.
 * A text with two different translations is left out, because only a person can choose.
 */
export function reusable(files, language) {
  const known = new Map(), open = [];
  for (const { source, target, sourceText, targetText, options, issues } of files) {
    const [from, to] = readPair(sourceText, targetText, options), suspect = new Set(issues.map(issue => issue.pointer)), format = options.format;
    const walk = (a, b, path, pointer) => {
      if (a.plural || !b) return;
      if (a.items) {
        for (const [key, node] of a.items) walk(node, b.items?.get(key), [...path, key], pointer + '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1'));
      } else if (usable(path, a.value, format) && typeof b.value === 'string' && b.value.trim() && b.value !== a.value && !suspect.has(pointer)) {
        known.set(a.value, known.has(a.value) && known.get(a.value) !== b.value ? null : b.value);
      }
    };
    walk(from, to, [], '');
    // A fuzzy entry has a translation that waits for a person.
    const missing = issues.filter(issue => ['missing', 'blank', 'untranslated'].includes(issue.code) && !issue.fuzzy && !plural.test(issue.path.at(-1)));
    if (missing.length) open.push(...rowsFor({ source, target, language, sourceText, targetText, options, issues: missing }, ['missing', 'blank', 'untranslated']).rows.filter(row => format !== 'po' || row.key === '/' + row.original.replaceAll('~', '~0').replaceAll('/', '~1')));
  }
  return open.flatMap(row => known.get(row.original) ? [{ ...row, translation: known.get(row.original) }] : []).map((row, i) => ({ ...row, line: i + 1 }));
}
