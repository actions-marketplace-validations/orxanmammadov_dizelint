import { parseTree, printParseErrorCode } from 'jsonc-parser';
import { compareMessages, simpleTokens, usesIcu } from './tokens.js';
import { categories, isPlural, pluralKey, relaxCount } from './plurals.js';
import { sameOpposites } from './opposites.js';
import { compareNumbers } from './numbers.js';
import { foreignWords } from './foreign.js';
import { compareLinks } from './links.js';
import { compareTags } from './tags.js';
import { holdsArray, parsePhp } from './php.js';
import { parseYaml } from './yaml.js';
import { holdsStrings, parseXml } from './xml.js';
import { holdsPairs, parseStrings } from './strings.js';
import { compareComposed } from './composed.js';
import { parseStringsDict } from './stringsdict.js';
import { parseStringCatalog } from './xcstrings.js';
import { parsePo } from './po.js';
import { parseXliff } from './xliff.js';
import { doubles, parseProperties, quotedAway } from './properties.js';
import { holdsResources, parseResx } from './resx.js';
import { holdsObject, parseJs } from './js.js';
import { knownLanguage, languageOf } from './pairs.js';
import { differentLanguages, looksUntranslated } from './untranslated.js';

export { localeOf } from './plurals.js';

export const rules = ['undefined', 'unfilled', 'hardcoded', 'duplicate', 'missing', 'extra', 'blank', 'type', 'placeholder', 'icu', 'tag', 'number', 'opposite', 'foreign', 'link', 'plural', 'untranslated', 'outdated'];
const warnings = new Set(['extra', 'tag', 'number', 'opposite', 'foreign', 'link', 'plural', 'untranslated']);
export const syntaxes = ['auto', 'simple', 'icu', 'laravel'];
export const formatOf = path => /\.php$/i.test(path) ? 'php' : /\.ya?ml$/i.test(path) ? 'yaml' : /\.arb$/i.test(path) ? 'arb' : /\.[cm]?[jt]s$/i.test(path) ? 'js' : /\.xml$/i.test(path) ? 'xml' : /\.strings$/i.test(path) ? 'strings' : /\.stringsdict$/i.test(path) ? 'stringsdict' : /\.xcstrings$/i.test(path) ? 'xcstrings' : /\.po$/i.test(path) ? 'po' : /\.xl(?:iff?|f)$/i.test(path) ? 'xliff' : /\.properties$/i.test(path) ? 'properties' : /\.resx$/i.test(path) ? 'resx' : 'json';
// The original texts are in the same file as the translations.
const twoSided = format => ['po', 'xliff'].includes(format);
/** Files that hold code, or only include another file, are not catalogs. */
export const holdsCatalog = (text, format) => ({ php: holdsArray, js: holdsObject, xml: holdsStrings, strings: holdsPairs, resx: holdsResources })[format]?.(text) ?? true;
const parsers = { php: parsePhp, yaml: parseYaml, js: parseJs, xml: parseXml, strings: parseStrings, stringsdict: parseStringsDict, xcstrings: parseStringCatalog, po: parsePo, xliff: parseXliff, properties: parseProperties, resx: parseResx };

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

// Where the text of a finding stands in its file, for corrections. Not part of the report.
const places = new WeakMap();
export const placeOf = issue => places.get(issue);

const equal = (a, b) => a.type === b.type && a.value === b.value && a.items?.size === b.items?.size &&
  [...a.items ?? []].every(([key, child]) => b.items.has(key) && equal(child, b.items.get(key)));
// Every format keeps the last of two equal keys, so the first text is lost.
const repeated = (key, first, again) => ({ key, line: again.line, firstLine: first.line, same: equal(first, again), place: first });

function duplicatesIn(tree, side, issues, path = []) {
  const seen = new Map();
  for (const item of tree.duplicates ?? []) seen.set(item.key, { ...item, same: item.same && (seen.get(item.key)?.same ?? true) });
  for (const { key, line, firstLine, same } of seen.values()) {
    issues.push({ code: 'duplicate', severity: same ? 'warning' : 'error', path: [...path, key], pointer: pointer([...path, key]),
      line: side === 'target' ? line : 1, sourceLine: side === 'source' ? line : null, firstLine, side });
  }
  for (const [key, child] of tree.items ?? []) if (child.items) duplicatesIn(child, side, issues, [...path, key]);
}

/** Was this problem of the source file already reported for another language? */
export function repeats(seen, source, issue) {
  if (issue.code !== 'duplicate' || issue.side !== 'source') return false;
  const id = source + '\0' + issue.pointer;
  return seen.has(id) || !seen.add(id);
}

// A source is usually compared with many translations in a row.
let latest;
function sourceCatalog(text, format) {
  // A string catalog names its own source language.
  if (latest?.text !== text || latest.format !== format) latest = { text, format, tree: catalog(text, 'source', format) };
  return latest.tree;
}

// All languages of a string catalog are in the same text.
let lines;
function lineStarts(text) {
  if (lines?.text === text) return lines.starts;
  const starts = [0];
  for (const match of text.matchAll(/\r\n?|\n/g)) starts.push(match.index + match[0].length);
  lines = { text, starts };
  return starts;
}

// Writing many texts reads the same file again and again.
const kept = { source: [], target: [] };
function catalog(text, side, format, locale) {
  if (typeof text !== 'string') throw new TypeError('Pass catalog text for ' + side);
  // An original is asked for again with each language.
  const own = kept[side], found = own.find(old => old.text === text && old.format === format && old.locale === locale);
  if (found) return found.tree;
  const tree = parsed(text, side, format, locale);
  own.push({ text, format, locale, tree });
  // The originals are asked for once per language, all of them in turn.
  let size = side === 'source' ? own.reduce((sum, old) => sum + old.text.length, 0) : 0;
  while (own.length > 3 && (side !== 'source' || size > 10_000_000)) size -= own.shift().text.length;
  return tree;
}

function parsed(text, side, format, locale) {
  const starts = lineStarts(text);
  function line(offset) {
    let lo = 0, hi = starts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return lo + 1;
  }
  if (parsers[format]) {
    const fail = (offset, detail) => { throw new CatalogError(side, line(offset), detail); };
    const place = ({ offset, items, duplicates, ...node }, depth) => {
      if (depth > 100) fail(offset, 'Maximum depth is 100');
      return { ...node, at: offset, line: line(offset), ...(duplicates?.length && { duplicates: duplicates.map(({ key, first, again }) =>
        repeated(key, place(first, depth + 1), place(again, depth + 1))) }), ...(items && { items: new Map([...items].map(([k, v]) => [k, place(v, depth + 1)])) }) };
    };
    return place(parsers[format](text, fail, locale), 0);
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
      const item = index(value, [...path, key], child.offset);
      if (row.items.has(key)) (row.duplicates ??= []).push(repeated(key, row.items.get(key), item));
      row.items.set(key, item);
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
  const real = key => !key.startsWith('@');
  return { ...tree, duplicates: tree.duplicates?.filter(item => real(item.key)), items: new Map([...tree.items].filter(([key]) => real(key))) };
}

// slang, a Flutter package, writes settings behind a key, "days(plural, param=n)", and notes under "@days".
const slang = /"[^"\n]+\((?:plural|cardinal|ordinal|rich|map|ignore\w+|param=\w+|context=\w+|interface=\w+)(?:,[^"\n()]*)?\)"\s*:/;
const withoutNotes = node => node.items ? { ...node, duplicates: node.duplicates?.filter(item => !String(item.key).startsWith('@')), items: new Map([...node.items].filter(([key]) => !String(key).startsWith('@')).map(([key, child]) => [key, withoutNotes(child)])) } : node;

// Does the text have "@:" without the key of a text behind it?
function brokenLink(source, original, text) {
  const named = key => key.split('.').reduce((node, part) => node?.items?.get(part) ?? [...node?.items ?? []].find(([name]) => String(name).replace(/\(.*\)$/, '') === part)?.[1], source);
  // The original can name a text in another file.
  const known = named(original.slice(2)) !== undefined;
  return [...text.matchAll(/@:([\w.({']?)([\w.]*)/g)].some(([, first, rest]) => !first || (known && /\w/.test(first) && named((first + rest).replace(/\.+$/, '')) === undefined));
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

// PrimeLocale and others do the same in JSON, JavaScript and PHP. There it is only a wrapper if both files name their own language.
function unwrapNamed(source, target, sourceLocale, locale) {
  const from = sourceLocale && wrapper(source), to = locale && wrapper(target);
  const own = (top, language) => top && !differentLanguages(language, languageOf(top.key));
  if (!own(from, sourceLocale)) return [source, target];
  return own(to, locale) ? [from.child, to.child] : target.items?.size === 0 ? [from.child, target] : [source, target];
}

/** The language that a JSON file has above its texts, as in { "tr": { … } }, when readPair() leaves it out. */
export function languageAbove(sourceText, targetText, { locale, sourceLocale, format = 'json', targetFormat = format } = {}) {
  if (format !== 'json' || targetFormat !== 'json' || !locale || !sourceLocale || !/^\uFEFF?\s*\{\s*"[\w-]{2,16}"\s*:\s*\{/.test(sourceText)) return undefined;
  const source = catalog(sourceText, 'source', format), target = catalog(targetText, 'target', format, locale);
  if (unwrapNamed(source, target, sourceLocale, locale)[0] === source) return undefined;
  return wrapper(target)?.key ?? locale;
}

/** Does this Rails file start with its own language? */
export function startsWithLanguage(text, locale) {
  const top = wrapper(catalog(text, 'source', 'yaml'));
  return !!top && !(locale && differentLanguages(locale, languageOf(top.key)));
}

/** Read both files as nodes like { type, value, items, line }. The language at the top of a Rails file is left out. */
export function readPair(sourceText, targetText, { locale, sourceLocale, format = 'json', targetFormat = format } = {}) {
  if (twoSided(format) && format === targetFormat) return [{ ...catalog(sourceText, 'source', format, sourceText === targetText ? 'source' : 'own'), duplicates: undefined }, catalog(targetText, 'target', format, 'target')];
  const source = sourceCatalog(sourceText, format), target = catalog(targetText, 'target', targetFormat, locale);
  // Nobody needs to translate a text that the code no longer uses.
  if (format === 'xcstrings') return [{ ...source, items: new Map([...source.items].filter(([key, node]) => !node.stale || target.items.has(key))) }, target];
  if (format === 'yaml' && targetFormat === 'yaml') return unwrap(source, target, sourceLocale, locale);
  if (['json', 'js', 'php'].includes(format) && ['json', 'js', 'php'].includes(targetFormat)) {
    const [from, to] = unwrapNamed(source, target, sourceLocale, locale);
    if (from !== source) return [from, to];
  }
  if (format === 'json' && targetFormat === 'json' && slang.test(sourceText)) return [withoutNotes(source), withoutNotes(target)];
  return [format === 'arb' ? messagesOf(source, 'source', sourceLocale) : source, targetFormat === 'arb' ? messagesOf(target, 'target', locale) : target];
}

export const emptyCatalog = { json: '{}', arb: '{}', js: 'export default {}', php: '<?php return [];', yaml: '', strings: '', stringsdict: '<plist version="1.0">\n<dict>\n</dict>\n</plist>', xml: '<resources>\n</resources>', xcstrings: '{"sourceLanguage":"en","strings":{}}', po: '', properties: '', resx: '<root>\n</root>', xliff: '<xliff version="1.2">\n<file>\n</file>\n</xliff>' };

/** How many messages a source has. Zero if it cannot be read. */
export function countMessages(text, format = 'json') {
  try { return check(text, emptyCatalog[format], { format }).checked; } catch { return 0; }
}

/**
 * Compare two complete JSON texts, or files with format "arb", "js", "php", "strings", "stringsdict", "xcstrings", "xml", "po", "xliff", "properties", "resx" or "yaml", keeping JSON Pointer paths and original line numbers.
 * The target may have another format, given as targetFormat.
 * With the locale of the target, plural keys follow the categories of that language.
 * With both locales, text that still equals the source is reported too.
 */
export function check(sourceText, targetText, { syntax = 'auto', locale, sourceLocale, format = 'json', targetFormat = format } = {}) {
  if (!syntaxes.includes(syntax)) throw new TypeError('Unknown syntax ' + syntax);
  const [source, target] = readPair(sourceText, targetText, { locale, sourceLocale, format, targetFormat });
  const translated = differentLanguages(sourceLocale, locale);
  const issues = [];
  duplicatesIn(source, 'source', issues);
  duplicatesIn(target, 'target', issues);
  // MessageFormat prints everything between two apostrophes as it is.
  const apostrophes = format === 'properties' && (doubles(target) || doubles(source));
  // The word list is English. Without a known language it matches nothing else.
  const english = !sourceLocale || !differentLanguages(sourceLocale, 'en'), texts = new Map(), all = [];
  let checked = 0;

  function walk(a, b, path, parentLine, plural, sourcePath) {
    function report(code, fields = {}) {
      const issue = {
        code, severity: warnings.has(code) ? 'warning' : 'error', path, pointer: pointer(path),
        line: b?.line ?? (format === 'xcstrings' || (twoSided(format) && sourceText === targetText) ? a.line : parentLine), sourceLine: a?.line ?? null,
        sourceType: a?.type, targetType: b?.type, ...(sourcePath && { sourcePath }), ...fields
      };
      if (b?.span) places.set(issue, b.span);
      issues.push(issue);
    }
    if (!a) return report('extra');
    if (format === 'po' && (a.plural || b?.plural)) return forms(a, b, path, report);
    // A PHP or JavaScript expression has no value that could be compared here.
    if (b && (a.type === 'expression' || b.type === 'expression')) {
      checked++;
      return;
    }
    if (a.type === 'composed' || b?.type === 'composed') {
      checked++;
      if (!b) return report('missing');
      return compareComposed(a, b, path, { locale, translated }, (code, own, node, fields) => {
        const nested = own.length > path.length;
        const issue = { code, severity: warnings.has(code) ? 'warning' : 'error', path: own, pointer: pointer(own), line: node.line, sourceLine: a.line,
          sourceType: nested ? 'string' : a.type, targetType: code === 'plural' ? undefined : nested ? 'string' : b.type, ...(nested && { sourcePath: path }), ...fields };
        issues.push(issue);
      });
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
    // A language may have plural or device forms where the source has one text, and the reverse.
    if (b && format === 'xcstrings' && b.items && a.type === 'string') {
      if (!sourcePath) checked++;
      for (const [key, form] of b.items) walk(a, form, [...path, key], b.line, isPlural(b) ? { category: key, other: a, ordinal: false } : undefined, path);
      return;
    }
    if (b && format === 'xcstrings' && a.items && b.type === 'string') {
      checked += a.items.size;
      return walk(a.items.get('other') ?? [...a.items.values()].at(-1), b, path, parentLine, undefined, path);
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
        // "...common" may bring this key from another file.
        if (b?.open && !b.items.has(k)) continue;
        if (b && forms && !b.items.has(k) && p.category !== 'other' && !forms.has(p.category)) continue;
        walk(child, b?.items.get(k), [...path, k], b?.line ?? parentLine, p);
        if (!b || b.open || !forms || p.category !== 'other' || ![...forms.keys()].some(c => b.items.has(p.prefix + c))) continue;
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
        else if (!a.open) walk(null, child, [...path, k], b.line);
      }
      return;
    }
    if (!sourcePath) checked++;
    if (!b) return report('missing', target.pending?.has(path[0]) ? { fuzzy: true } : {});
    if (a.type !== 'string') return;
    if (a.value.trim() && !b.value.trim()) return report('blank');
    if (english && !plural && !a.named && !texts.has(a.value)) texts.set(a.value, { value: b.value, source: a.value, report });
    if (!a.named) all.push({ source: a.value, value: b.value, report });
    let problem = a.named ? null : compareMessages(a.value, b.value, syntax, format);
    if (plural) problem = relaxCount(problem, plural, categories(locale, plural.ordinal), simpleTokens(plural.other.value, { objects: format === 'xcstrings' }), ['xml', 'xcstrings'].includes(format));
    // gettext refuses a translation that loses the line break at the start or the end.
    if (!problem && format === 'po' && a.value.trim()) {
      const breaks = [/^\n/, /\n$/].filter(at => at.test(a.value) !== at.test(b.value));
      if (breaks.length) problem = { code: 'placeholder', syntax: 'simple', missing: breaks.some(at => at.test(a.value)) ? ['\\n'] : [], unexpected: breaks.some(at => at.test(b.value)) ? ['\\n'] : [] };
    }
    if (!problem && apostrophes && !quotedAway(a.value).length) {
      const lost = quotedAway(b.value), suggestion = b.value.replace(/''|'/g, "''");
      if (lost.length) problem = { code: 'placeholder', syntax: 'simple', missing: lost, unexpected: [], quoted: true, ...(!quotedAway(suggestion).length && { suggestion }) };
    }
    // vue-i18n and slang print the text of another key for "@:cart.title". A translation can leave that out, but not break it.
    if (!problem && !a.named && format === 'json' && /^@:[\w.]+$/.test(a.value) && b.value !== a.value && brokenLink(source, a.value, b.value)) problem = { code: 'placeholder', syntax: 'simple', missing: [a.value], unexpected: [b.value], suggestion: a.value };
    if (problem) report(problem.code, problem);
    const markup = a.named ? null : compareTags(a.value, b.value, usesIcu(a.value, b.value, syntax) || a.value.includes('|'));
    if (markup) report('tag', markup);
    const link = a.named ? null : compareLinks(a.value, b.value);
    if (link) report('link', link);
    // A plural form such as "1 file" may use its own number.
    const number = a.named || problem || plural || usesIcu(a.value, b.value, syntax) ? null : compareNumbers(a.value, b.value);
    if (number) report('number', number);
    if (translated && !problem && !markup && looksUntranslated(a.value, b.value)) report('untranslated');
  }
  // gettext numbers the plural forms, and the head of the file tells which numbers each one is for.
  function forms(a, b, path, report) {
    checked++;
    if (!b) return report('missing', target.pending?.has(path[0]) ? { fuzzy: true } : {});
    // The texts without a plural of their own, as in a file with other originals.
    const other = a.items?.get('other') ?? a, one = a.items?.get('one') ?? a;
    if (!b.items) return walk(other, b, path, b.line, undefined, a.items ? [...path, 'other'] : path);
    for (const [key, form] of b.items) {
      const own = [...path, key], [model, name] = form.one ? [one, 'one'] : [other, 'other'];
      let problem = compareMessages(other.value, form.value, syntax, format);
      // "One file" needs no number, but "21 files" does, even if a language uses the form of 1 for it.
      if (problem && !form.often) {
        const left = problem.missing?.filter(raw => !/^(?:%(?:\d+\$)?l*[dius]|%\(\w+\)[dis]|\{\w*\})$/.test(raw));
        if ((left && !left.length && !problem.unexpected.length) || !compareMessages(one.value, form.value, syntax, format)) problem = null;
      }
      const issue = fields => issues.push({ severity: warnings.has(fields.code) ? 'warning' : 'error', path: own, pointer: pointer(own), line: form.line, sourceLine: a.line, sourceType: 'string', targetType: 'string', sourcePath: a.items ? [...path, name] : path, ...fields });
      if (problem) { const { suggestion, ...rest } = problem; issue({ ...rest, ...(suggestion !== undefined && { suggestion }) }); if (form.span) places.set(issues.at(-1), form.span); }
      const markup = compareTags(model.value, form.value, true);
      if (markup) issue(markup);
    }
    for (const key of b.absent ?? []) issues.push({ code: 'missing', severity: 'error', path: [...path, key], pointer: pointer([...path, key]), line: b.line, sourceLine: a.line, sourceType: 'string', sourcePath: a.items ? [...path, 'other'] : path });
  }
  walk(source, target, [], 1);
  for (const [entry, other] of sameOpposites(texts)) entry.report('opposite', { opposite: other.source, own: entry.source });
  for (const [entry, words] of foreignWords(all, locale)) entry.report('foreign', { missing: [], unexpected: words });
  return { checked, issues };
}
