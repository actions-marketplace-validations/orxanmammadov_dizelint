import { androidLocale, languageOf } from './pairs.js';

// i18next writes one key per plural category ("item_one", "item_other").
// Rails and others nest them: { "one": …, "other": … }.
const suffix = /^(?:(.*)_)?(zero|one|two|few|many|other)$/s;
const named = /^(?:\{\{\s*-?\s*count\s*(?:,[^{}]*)?\}\}|[%$]?\{\s*count\s*\}|%\(count\)[a-zA-Z])$/;
// Projects also pass the formatted number, as in "{{formattedCount}} games".
const numeric = /^[%$]?\{\{?\s*-?\s*(?:number|num|n|total|amount|quantity|\w*_?count|\w+Count)\s*\}?\}$/;
const cache = new Map();

function supported(tag) {
  try { return Intl.PluralRules.supportedLocalesOf(tag).length > 0; } catch { return false; }
}

// JavaScript projects write "trTR.ts", because it is a variable name too.
const camel = /^([a-z]{2})([A-Z]{2})$/;

/** Guess a locale from "tr.json", "messages.az.json", "locales/pt_BR/common.json" or "app_ru.json". */
export function localeOf(path) {
  // Asked for every finding, but there are only some files.
  const key = String(path);
  if (!locales.has(key)) locales.set(key, findLocale(key));
  return locales.get(key);
}
const locales = new Map();
function findLocale(path) {
  const parts = String(path).split(/[\\/]/).filter(Boolean).reverse();
  if (!parts.length) return undefined;
  const android = androidLocale(path);
  if (android) return supported(android) ? android : undefined;
  const stem = parts[0].replace(/\.(?:json|arb|php|po|xliff?|xlf|properties|resx|strings(?:dict)?|xml|ya?ml|[cm]?[jt]s)$/i, '').replace(camel, '$1-$2');
  const candidates = [stem, ...stem.split('.').reverse(), ...parts.slice(1, 3).map(part => part.replace(/\.lproj$/i, '')),
    stem.match(/[_-]([a-z]{2}(?:[_-][A-Z]{2})?)$/)?.[1] ?? '']
    // Folders for code and for a system, although they are language codes too.
    .filter(candidate => !/^(?:src|mac)$/i.test(candidate));
  for (const candidate of candidates) {
    if (!/^[a-z]{2,3}(?:[-_][a-z]{4})?(?:[-_](?:[a-z]{2}|\d{3}))?$/i.test(candidate)) continue;
    const tag = candidate.replaceAll('_', '-');
    if (supported(tag)) return tag;
  }
  // "cn/app.json" is Chinese.
  for (const candidate of candidates) if (languageOf(candidate) !== candidate) return languageOf(candidate);
  return undefined;
}

/** Which categories a locale has, and which whole numbers select each of them. */
export function categories(locale, ordinal = false) {
  if (!locale) return null;
  const id = locale + ordinal;
  if (!cache.has(id)) {
    const rules = new Intl.PluralRules(locale, { type: ordinal ? 'ordinal' : 'cardinal' });
    const all = new Map(rules.resolvedOptions().pluralCategories.map(c => [c, 0]));
    for (let n = 0; n <= 200; n++) {
      const category = rules.select(n);
      all.set(category, (all.get(category) ?? 0) + 1);
    }
    cache.set(id, all);
  }
  return cache.get(id);
}

/** Describe a plural key when the source catalog has the matching "other" form. */
export function pluralKey(items, key) {
  const match = typeof key === 'string' ? key.match(suffix) : null;
  if (!match) return null;
  const [, base, category] = match;
  if (base === undefined && ![...items.keys()].every(k => typeof k === 'string' && suffix.exec(k)?.[1] === undefined && suffix.test(k))) return null;
  const prefix = base === undefined ? '' : base + '_';
  const other = items.get(prefix + 'other');
  if (other?.type !== 'string') return null;
  // "close_other" alone is a name. A sibling form or a count makes it a plural.
  const sibling = ['zero', 'one', 'two', 'few', 'many'].some(form => items.has(prefix + form));
  if (!sibling && !/\{\{\s*-?\s*count\b|\{\s*count\s*\}|%\(count\)/.test(other.value)) return null;
  return { prefix, category, other, ordinal: base === 'ordinal' || !!base?.endsWith('_ordinal') };
}

/** Is this a nested plural such as { one, other }? */
export function isPlural(node) {
  return node?.type === 'object' && node.items.get('other')?.type === 'string' &&
    [...node.items.keys()].every(key => typeof key === 'string' && /^(?:zero|one|two|few|many|other)$/.test(key));
}

/** "one day" may replace "{{count}} day", but only where the form covers a single number. */
export function relaxCount(problem, plural, forms, otherTokens, printf = false) {
  if (problem?.code !== 'placeholder' || problem.syntax !== 'simple') return problem;
  // Android passes the number as an ordinary argument. Without a second one it is the only candidate.
  const count = { test: raw => named.test(raw) || (printf && /^%/.test(raw) && (otherTokens.length === 1 || /d$/.test(raw))) };
  const single = forms ? (forms.get(plural.category) ?? 1) === 1 : ['zero', 'one', 'two'].includes(plural.category);
  const missing = single ? problem.missing.filter(raw => !count.test(raw) && !numeric.test(raw)) : problem.missing;
  const unexpected = problem.unexpected.filter(raw => !(count.test(raw) && otherTokens.some(t => count.test(t.raw))));
  if (missing.length === problem.missing.length && unexpected.length === problem.unexpected.length) return problem;
  if (!missing.length && !unexpected.length) return null;
  const { suggestion, ...rest } = problem;
  return { ...rest, missing, unexpected };
}
