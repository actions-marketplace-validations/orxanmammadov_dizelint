import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, sep } from 'node:path';
import { holdsArray } from './php.js';

const tag = '[a-z]{2,3}(?:[-_][a-z]{4})?(?:[-_](?:[a-z]{2}|\\d{3}))?';
const SLOT = '\0';
const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
// Country codes often used by mistake as language codes.
const countries = { by: 'be', cn: 'zh', cz: 'cs', dk: 'da', ge: 'ka', gr: 'el', jp: 'ja', kr: 'ko', kz: 'kk', rs: 'sr', ua: 'uk', vn: 'vi' };
const quote = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normal = value => value.toLowerCase().replaceAll('_', '-');

function known(value) {
  const code = value.split(/[-_]/)[0].toLowerCase();
  try { return code in countries || names.of(code) !== undefined; } catch { return false; }
}

const speech = value => countries[value.toLowerCase().split(/[-_]/)[0]] ?? value;

/** List .json and .php files below a folder. Hidden folders, installed packages and symbolic links are skipped. */
function catalogFiles(root, ignored, inside = '') {
  const files = [];
  for (const entry of readdirSync(join(root, inside), { withFileTypes: true })) {
    const path = inside + entry.name;
    if (ignored(path)) continue;
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      // Laravel keeps published translations in "lang/vendor". Composer's folder has an autoloader.
      if (entry.name === 'vendor' && existsSync(join(root, path, 'autoload.php'))) continue;
      files.push(...catalogFiles(root, ignored, path + '/'));
    } else if (entry.isFile() && /\.(?:json|php)$/i.test(entry.name)) files.push(path);
  }
  return files;
}

/**
 * Pair source catalogs with their translations by path: "en.json" with "tr.json",
 * "en/app.json" with "tr/app.json", "app.en.json" with "app.tr.json".
 * A pair with absent: true is a file the other catalogs of that language suggest.
 */
export function pairCatalogs(files, language = 'en') {
  if (!new RegExp('^' + tag + '$', 'i').test(language) || !known(language)) throw new Error('Unknown source language ' + language);
  const wanted = normal(language);
  const token = quote(wanted).replaceAll('-', '[-_]') + (wanted.includes('-') ? '' : '(?:[-_][a-z]{4})?(?:[-_](?:[a-z]{2}|\\d{3}))?');
  // A folder or dotted part, or the end of a file name such as "app_en.json".
  const find = new RegExp('(?<=^|[/.]|[-_](?=[^/]*$))' + token + '(?=[/.])', 'gi');
  const rank = value => [wanted, wanted + '-us'].indexOf(normal(value)) >>> 0;

  function matches(template) {
    let first = true;
    const pattern = template.split(SLOT).map(quote).reduce((left, right) => {
      const slot = first ? '(' + tag + ')' : '\\1';
      first = false;
      return left + slot + right;
    });
    const regex = new RegExp('^' + pattern + '$', 'i');
    const found = [];
    for (const file of files) {
      const locale = regex.exec(file)?.[1];
      if (locale) found.push({ file, locale });
    }
    return found;
  }

  const groups = new Map();
  for (const file of files) {
    const hits = [...file.matchAll(find)];
    const last = hits.at(-1);
    if (!last) continue;
    const value = last[0];
    const fill = list => list.reduceRight((path, hit) =>
      path.slice(0, hit.index) + SLOT + path.slice(hit.index + value.length), file);
    // "en/app.en.json" changes twice, "docs/en/i18n/en.json" only at the end.
    const templates = [...new Set([fill(hits.filter(hit => hit[0] === value)), fill([last])])];
    for (const template of templates) {
      const group = groups.get(template) ?? { found: matches(template) };
      if (template !== templates.at(-1) && !group.found.some(item => item.file !== file && known(item.locale))) continue;
      if (!group.source || rank(value) < rank(group.value)) Object.assign(group, { source: file, value });
      groups.set(template, group);
      break;
    }
  }

  const pairs = [], unknown = [], roots = new Map();
  for (const [template, { source, found }] of groups) {
    const targets = new Map();
    for (const { file, locale } of found) {
      if (file === source) continue;
      if (known(locale)) targets.set(locale, file);
      else if (/^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(locale)) unknown.push(file);
    }
    for (const [locale, target] of targets) pairs.push({ source, target, locale: speech(locale) });
    // Only folders per language promise the same set of files.
    const at = template.indexOf(SLOT);
    if (template[at + 1] !== '/') continue;
    const root = template.slice(0, at);
    if (!roots.has(root)) roots.set(root, { locales: new Set(), groups: [] });
    for (const locale of targets.keys()) roots.get(root).locales.add(locale);
    roots.get(root).groups.push({ template, source, targets });
  }
  for (const { locales, groups: list } of roots.values()) {
    for (const { template, source, targets } of list) for (const locale of locales) {
      if (!targets.has(locale)) pairs.push({ source, target: template.replaceAll(SLOT, locale), locale: speech(locale), absent: true });
    }
  }
  const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  return {
    pairs: pairs.sort((a, b) => order(a.source, b.source) || order(a.target, b.target)),
    unknown: [...new Set(unknown)].sort()
  };
}

/** Find the catalogs of a folder. Paths use "/" on every system, so reports stay comparable. */
export function discover(folder, language = 'en', { shown = folder, ignored = () => false } = {}) {
  const full = file => posix.join(shown.split(sep).join('/'), file);
  const hidden = file => ignored(full(file));
  const found = pairCatalogs(catalogFiles(folder, hidden), language);
  // PHP files that hold code, or only include another file, are not catalogs.
  const data = new Map();
  const isCatalog = file => {
    if (!/\.php$/i.test(file)) return true;
    if (!data.has(file)) data.set(file, holdsArray(readFileSync(join(folder, file), 'utf8')));
    return data.get(file);
  };
  const skipped = new Map(found.unknown.map(file => [file, 'unknown language code']));
  const pairs = found.pairs.filter(pair => {
    if (pair.absent && hidden(pair.target)) return false;
    const code = [pair.source, ...(pair.absent ? [] : [pair.target])].find(file => !isCatalog(file));
    if (code) skipped.set(code, 'no PHP array to read');
    return !code;
  });
  if (!pairs.length) throw new Error('No ' + language + ' JSON or PHP catalog with translations in ' + folder);
  return {
    pairs: pairs.map(pair => ({ ...pair, source: full(pair.source), target: full(pair.target) })),
    skipped: [...skipped].map(([file, reason]) => ({ file: full(file), reason }))
  };
}

/** The single finding for a translation file that does not exist. */
export const absentFile = { code: 'missing', severity: 'error', path: [], pointer: '', line: 1, sourceLine: 1, absent: true };
