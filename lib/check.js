import { parseTree, printParseErrorCode } from 'jsonc-parser';
import { compareMessages, simpleTokens, usesIcu } from './tokens.js';
import { categories, isPlural, pluralKey, relaxCount } from './plurals.js';
import { compareTags } from './tags.js';
import { parsePhp } from './php.js';
import { parseYaml } from './yaml.js';
import { knownLanguage, languageOf } from './pairs.js';
import { differentLanguages, looksUntranslated } from './untranslated.js';

export { localeOf } from './plurals.js';

export const rules = ['missing', 'extra', 'blank', 'type', 'placeholder', 'icu', 'tag', 'plural', 'untranslated'];
const warnings = new Set(['extra', 'tag', 'plural', 'untranslated']);
export const syntaxes = ['auto', 'simple', 'icu', 'laravel'];
export const formatOf = path => /\.php$/i.test(path) ? 'php' : /\.ya?ml$/i.test(path) ? 'yaml' : /\.arb$/i.test(path) ? 'arb' : 'json';

export class CatalogError extends Error {
  constructor(side, line, detail) {
    super(side + ' L' + line + ' — ' + detail);
    this.side = side;
    this.line = line;
    this.detail = detail;
  }
}

export function pointer(path) {
  return path.map(part => '/' + String(part).replaceAll('~', '~0').replaceAll('/', '~1')).join('');
}

// A source is usually compared with many translations in a row.
let latest;
function sourceCatalog(text, format) {
  if (latest?.text !== text || latest.format !== format) latest = { text, format, tree: catalog(text, 'source', format) };
  return latest.tree;
}

function catalog(text, side, format) {
  if (typeof text !== 'string') throw new TypeError('Pass catalog text for ' + side);
  const starts = [0];
  for (const match of text.matchAll(/\r\n?|\n/g)) starts.push(match.index + match[0].length);
  function line(offset) {
    let lo = 0, hi = starts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return lo + 1;
  }
  if (format === 'php' || format === 'yaml') {
    const fail = (offset, detail) => { throw new CatalogError(side, line(offset), detail); };
    const place = ({ offset, items, ...node }, depth) => {
      if (depth > 100) fail(offset, 'Maximum depth is 100');
      return { ...node, line: line(offset), ...(items && { items: new Map([...items].map(([k, v]) => [k, place(v, depth + 1)])) }) };
    };
    return place((format === 'php' ? parsePhp : parseYaml)(text, fail), 0);
  }
  const errors = [];
  let tree;
  const plain = text.replace(/^\uFEFF/, ' ');
  try {
    tree = parseTree(plain, errors, { disallowComments: true, allowTrailingComma: false });
  } catch {
    throw new CatalogError(side, 1, 'Invalid or deeply nested JSON');
  }
  if (errors.length) throw new CatalogError(side, line(errors[0].offset), printParseErrorCode(errors[0].error));
  if (tree?.type !== 'object') throw new CatalogError(side, 1, 'Expected a JSON object');
  try { JSON.parse(plain); } catch { throw new CatalogError(side, 1, 'Invalid JSON'); }

  function index(node, path, start = node.offset) {
    const row = { type: node.type, line: line(start), value: node.value };
    if (path.length > 100) throw new CatalogError(side, row.line, 'Maximum depth is 100');
    if (!node.children) return row;
    row.items = new Map();
    for (const [i, child] of node.children.entries()) {
      const [key, value] = node.type === 'array' ? [i, child] : [child.children[0].value, child.children[1]];
      if (row.items.has(key)) throw new CatalogError(side, line(child.offset), 'Duplicate key ' + pointer([...path, key]));
      row.items.set(key, index(value, [...path, key], child.offset));
    }
    return row;
  }
  return index(tree, []);
}

// Flutter describes messages in keys that start with "@". They are not translated.
function messagesOf(tree, side, locale) {
  const own = tree.items.get('@@locale');
  // Flutter refuses to build when this differs from the file name.
  if (locale && own?.type === 'string' && differentLanguages(locale, languageOf(own.value)))
    throw new CatalogError(side, own.line, 'Expected @@locale "' + locale + '", found "' + own.value + '"');
  return { ...tree, items: new Map([...tree.items].filter(([key]) => !key.startsWith('@'))) };
}

// Rails wraps a catalog in its language: "tr:" above everything else.
function wrapper(tree) {
  const [key, child] = tree.items?.size === 1 ? tree.items.entries().next().value : [];
  return child?.type === 'object' && knownLanguage(key) ? { key, child } : null;
}

function unwrap(source, target, sourceLocale, locale) {
  const from = wrapper(source), to = wrapper(target);
  if (!from || (sourceLocale && differentLanguages(sourceLocale, languageOf(from.key)))) return [source, target];
  if (!to) return target.items.size ? [source, target] : [from.child, target];
  // Rails ignores a Turkish file that still starts with "en:".
  if (locale && differentLanguages(locale, languageOf(to.key)))
    throw new CatalogError('target', to.child.line, 'Expected the language "' + locale + '" at the top, found "' + to.key + '"');
  return [from.child, to.child];
}

export const emptyCatalog = { json: '{}', arb: '{}', php: '<?php return [];', yaml: '' };

/** How many messages a source has. Zero if it cannot be read. */
export function countMessages(text, format = 'json') {
  try { return check(text, emptyCatalog[format], { format }).checked; } catch { return 0; }
}

/**
 * Compare two complete JSON texts, or files with format "arb", "php" or "yaml", keeping JSON Pointer paths and original line numbers.
 * With the locale of the target, plural keys follow the categories of that language.
 * With both locales, text that still equals the source is reported too.
 */
export function check(sourceText, targetText, { syntax = 'auto', locale, sourceLocale, format = 'json' } = {}) {
  if (!syntaxes.includes(syntax)) throw new TypeError('Unknown syntax ' + syntax);
  let source = sourceCatalog(sourceText, format);
  let target = catalog(targetText, 'target', format);
  if (format === 'yaml') [source, target] = unwrap(source, target, sourceLocale, locale);
  if (format === 'arb') [source, target] = [messagesOf(source, 'source', sourceLocale), messagesOf(target, 'target', locale)];
  const translated = differentLanguages(sourceLocale, locale);
  const issues = [];
  let checked = 0;

  function walk(a, b, path, parentLine, plural, sourcePath) {
    function report(code, fields = {}) {
      issues.push({
        code, severity: warnings.has(code) ? 'warning' : 'error', path, pointer: pointer(path),
        line: b?.line ?? parentLine, sourceLine: a?.line ?? null,
        sourceType: a?.type, targetType: b?.type, ...(sourcePath && { sourcePath }), ...fields
      });
    }
    if (!a) return report('extra');
    // A PHP expression has no value that could be compared here.
    if (b && (a.type === 'expression' || b.type === 'expression')) {
      checked++;
      return;
    }
    // Rails accepts one text for every number in place of { one, other }, and the reverse.
    if (b && format === 'yaml' && isPlural(a) && b.type === 'string') {
      checked += a.items.size;
      return walk(a.items.get('other'), b, path, parentLine, undefined, [...path, 'other']);
    }
    if (b && format === 'yaml' && isPlural(b) && a.type === 'string') {
      checked++;
      for (const [key, form] of b.items) walk(a, form, [...path, key], b.line, { category: key, other: a, ordinal: false }, path);
      return;
    }
    if (b && a.type !== b.type) {
      if (!sourcePath) checked++;
      return report('type');
    }
    if (a.items?.size || (b && a.items)) {
      const pluralOf = key => a.type === 'object' ? pluralKey(a.items, key) : null;
      const otherPath = p => [...path, p.prefix + 'other'];
      for (const [k, child] of a.items) {
        const p = pluralOf(k), forms = p && categories(locale, p.ordinal);
        // Japanese has no "one" form, so its absence is correct.
        if (b && forms && !b.items.has(k) && p.category !== 'other' && !forms.has(p.category)) continue;
        walk(child, b?.items.get(k), [...path, k], b?.line ?? parentLine, p);
        if (!b || !forms || p.category !== 'other' || ![...forms.keys()].some(c => b.items.has(p.prefix + c))) continue;
        for (const [category, uses] of forms) {
          const key = p.prefix + category;
          // A source without "one" ("and {{count}} others") never needs it.
          if (category !== 'one' && uses && !a.items.has(key) && !b.items.has(key)) {
            issues.push({
              code: 'plural', severity: 'warning', path: [...path, key], pointer: pointer([...path, key]),
              line: b.line, sourceLine: child.line, sourceType: child.type, sourcePath: otherPath(p), category
            });
          }
        }
      }
      if (b) for (const [k, child] of b.items) {
        if (a.items.has(k)) continue;
        const p = pluralOf(k);
        // A Russian "few" form has no English counterpart. Compare it with "other".
        if (p && categories(locale, p.ordinal)?.has(p.category)) walk(p.other, child, [...path, k], b.line, p, otherPath(p));
        else walk(null, child, [...path, k], b.line);
      }
      return;
    }
    if (!sourcePath) checked++;
    if (!b) return report('missing');
    if (a.type !== 'string') return;
    if (a.value.trim() && !b.value.trim()) return report('blank');
    let problem = compareMessages(a.value, b.value, syntax, format);
    if (plural) problem = relaxCount(problem, plural, categories(locale, plural.ordinal), simpleTokens(plural.other.value));
    if (problem) report(problem.code, problem);
    const markup = compareTags(a.value, b.value, usesIcu(a.value, b.value, syntax) || a.value.includes('|'));
    if (markup) report('tag', markup);
    if (translated && !problem && !markup && looksUntranslated(a.value, b.value)) report('untranslated');
  }
  walk(source, target, [], 1);
  return { checked, issues };
}
