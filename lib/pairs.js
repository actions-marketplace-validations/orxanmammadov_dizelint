// Path handling only, so the browser page can use it too.
const tag = '[a-z]{2,3}(?:[-_][a-z]{4})?(?:[-_](?:[a-z]{2}|\\d{3}))?';
const whole = new RegExp('^' + tag + '$', 'i');
const SLOT = '\0';
// Android: "values-pt-rBR/strings.xml", with the source in "values".
const values = /(^|\/)values(?:-([^/]+))?\/([^/]+\.xml)$/i;

/** The language of an Android folder, as in "pt-BR". Undefined for "values-night" and other paths. */
export function androidLocale(path) {
  const name = values.exec(path.replaceAll('\\', '/'))?.[2];
  const [, plain, region] = /^([a-z]{2,3})(?:-r([a-z]{2}|\d{3}))?$/i.exec(name ?? '') ?? [];
  const locale = plain ? plain + (region ? '-' + region : '') : /^b\+[a-z\d+]+$/i.test(name) ? name.slice(2).replaceAll('+', '-') : undefined;
  // "values-car" is for screens in cars.
  return locale && locale !== 'car' && knownLanguage(locale) ? locale : undefined;
}

/** Does one file of this type hold all languages? */
export const isStringCatalog = path => /\.xcstrings$/i.test(path);
/** Does a file of this type bring its original texts along? See ownPairs(). */
export const hasOriginals = path => /\.(?:xcstrings|po|xlf|xliff)$/i.test(path);
// "messages_tr.properties" and "Resources.tr.resx" belong to a file without a language.
const suffixed = /^(.*?)(?:_([a-z]{2,3}(?:_[A-Za-z]{4})?(?:_[A-Za-z]{2}|_\d{3})?)(\.properties)|\.([a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2}|-\d{3})?)(\.resx))$/i;

// The Flutter package slang lists there what a language lacks.
const lists = /(?:^|\/)_(?:missing|unused)_translations[^/]*$/;

/** Is this a file type that can hold translations? */
export const isCatalogPath = path => !lists.test(path) && (values.test(path) || /strings[^/]*\.xml$/i.test(path) || /\.(?:json|arb|php|xcstrings|po|xliff?|xlf|properties|resx|strings(?:dict)?|ya?ml|(?<!\.d\.)[cm]?[jt]s)$/i.test(path));
const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
// Country codes often used by mistake as language codes.
const countries = { by: 'be', cn: 'zh', cz: 'cs', dk: 'da', ge: 'ka', gr: 'el', jp: 'ja', kr: 'ko', kz: 'kk', rs: 'sr', ua: 'uk', vn: 'vi' };
const quote = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normal = value => value.toLowerCase().replaceAll('_', '-');

// Xcode keeps the texts of the source language in "Base.lproj" or "en.lproj".
const base = /(?<=^|\/)Base(?=\.lproj\/[^/]+\.strings(?:dict)?$)/;
const below = new RegExp('^((?:.*/)?)([^/.]+)/([^/]*[._-])?(' + tag + ')(\\.\\w+)$', 'i');
const dashed = path => path.replace(/(?<=^|\/)([a-z]{2})([A-Z]{2})(?=\.\w+$)/, '$1-$2');

export function knownLanguage(value) {
  if (!whole.test(value)) return false;
  const code = value.split(/[-_]/)[0].toLowerCase();
  try { return code in countries || names.of(code) !== undefined; } catch { return false; }
}

export const languageOf = value => countries[value.toLowerCase().split(/[-_]/)[0]] ?? value;

/**
 * Pair source catalogs with their translations by path: "en.json" with "tr.json",
 * "en/app.json" with "tr/app.json", "app.en.json" with "app.tr.json".
 * A pair with absent: true is a file the other catalogs of that language suggest.
 */
export function pairCatalogs(paths, language = 'en') {
  // Read "trTR.ts" as "tr-TR.ts", and return the real name.
  const known = new Set(paths), real = new Map(paths.map(path => [path, path]));
  const bases = [];
  for (const path of paths) {
    if (hasOriginals(path)) { real.delete(path); continue; }
    if (/\.(?:properties|resx)$/i.test(path)) {
      const [, stem, a, one, b, two] = suffixed.exec(path) ?? [], locale = a ?? b, main = stem + (one ?? two);
      if (locale && knownLanguage(locale) && known.has(main)) {
        real.delete(path);
        if (![normal(language), normal(language) + '-us'].includes(normal(locale))) bases.push({ source: main, target: path, locale: languageOf(locale).replaceAll('_', '-'), sourceLocale: language });
        continue;
      }
    }
    if (/\.xml$/i.test(path)) {
      real.delete(path);
      // Gradle copies all texts into "build".
      const [folder, start, qualifier, name] = values.exec(path) ?? [];
      if (!folder || /(?:^|\/)build\//.test(path)) continue;
      const locale = qualifier && androidLocale(path), base = path.slice(0, -folder.length) + start + 'values/' + name;
      if (locale && normal(locale) !== normal(language) && known.has(base)) bases.push({ source: base, target: path, locale, sourceLocale: language });
      continue;
    }
    const english = path.replace(base, language);
    const spelled = english !== path && !known.has(english) ? english : dashed(path);
    if (real.has(spelled)) continue;
    real.delete(path);
    real.set(spelled, path);
  }
  // "locales/en.yml" has its translations in "locales/crowdin/de.yml".
  for (const path of [...real.keys()]) {
    const [, folder, inside, start = '', code, end] = below.exec(path) ?? [];
    if (folder === undefined || !knownLanguage(code) || knownLanguage(inside)) continue;
    const at = folder + start + code + end;
    if (real.has(folder + start + language + end) && !real.has(folder + inside + '/' + start + language + end) && !real.has(at)) { real.set(at, real.get(path)); real.delete(path); }
  }
  const files = [...real.keys()], original = path => real.get(path) ?? path;
  if (!knownLanguage(language)) throw new Error('Unknown source language ' + language);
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
      if (template !== templates.at(-1) && !group.found.some(item => item.file !== file && knownLanguage(item.locale))) continue;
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
      if (knownLanguage(locale)) targets.set(locale, file);
      else if (/^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(locale)) unknown.push(file);
    }
    // Beside Chinese, "tw" is Taiwan. Alone it is Twi.
    const chinese = [...targets.keys()].some(locale => /^(?:cn|zh)(?:$|[-_])/i.test(locale));
    for (const [locale, target] of targets) pairs.push({ source, target, locale: chinese && /^tw$/i.test(locale) ? 'zh-TW' : languageOf(locale) });
    // Only folders per language promise the same set of files.
    const at = template.indexOf(SLOT);
    if (template[at + 1] !== '/' && !template.startsWith('.lproj/', at + 1)) continue;
    const root = template.slice(0, at);
    if (!roots.has(root)) roots.set(root, { locales: new Set(), groups: [] });
    for (const locale of targets.keys()) roots.get(root).locales.add(locale);
    roots.get(root).groups.push({ template, source, targets });
  }
  for (const { locales, groups: list } of roots.values()) {
    for (const { template, source, targets } of list) for (const locale of locales) {
      if (!targets.has(locale)) pairs.push({ source, target: template.replaceAll(SLOT, locale), locale: languageOf(locale), absent: true });
    }
  }
  // "js-de.yml" is no language beside "de.yml", but the translation of "js-en.yml".
  const paired = new Set(pairs.flatMap(pair => [pair.source, pair.target]));
  const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  return {
    pairs: [...pairs.map(pair => ({ ...pair, source: original(pair.source), target: original(pair.target) })), ...bases].sort((a, b) => order(a.source, b.source) || order(a.target, b.target)),
    unknown: [...new Set(unknown.filter(file => !paired.has(file)).map(original))].sort()
  };
}

/** The single finding for a translation file that does not exist. */
export const absentFile = { code: 'missing', severity: 'error', path: [], pointer: '', line: 1, sourceLine: 1, absent: true };

/** Language codes that occur in paths, English first. Each is a possible source language. */
export function languagesIn(files) {
  // The lookahead finds "en" inside "app_en.json" as well, where "app_en" looks like a language with a region.
  const find = new RegExp('(?<=^|[/._-])(?=(' + tag + ')[/.])', 'gi');
  const found = new Set();
  for (const file of files.filter(path => !/\.xml$/i.test(path) && !hasOriginals(path)).map(dashed)) {
    let end = 0;
    for (const { index, 1: value } of file.matchAll(find)) {
      // "BR" in "pt_BR" is a region, not Breton.
      if (index < end || !knownLanguage(value)) continue;
      found.add(normal(value));
      end = index + value.length;
    }
  }
  // The default folder of an Android or Apple project does not name its language. It is usually English.
  if (files.some(file => values.test(file) || base.test(file) || hasOriginals(file) || files.includes(suffixed.exec(file)?.slice(1).filter((part, i) => part && (i === 0 || part.startsWith('.'))).join('')))) found.add('en');
  return [...found].sort((a, b) => (b === 'en') - (a === 'en') || (a < b ? -1 : 1));
}

/** Count source messages whose translation exists, has no error and is not a copy of the source. */
export function progress({ checked, issues }) {
  // Forms inside a message belong to it. Additional keys such as "day_few" have no source message.
  const inside = i => !i.sourcePath || i.sourcePath.every((key, at) => i.path[at] === key);
  const broken = new Set(issues.filter(i => (i.severity === 'error' || i.code === 'untranslated') && i.side !== 'source' && inside(i)).map(i => i.sourcePath ? '/' + i.sourcePath.map(key => String(key).replaceAll('~', '~0').replaceAll('/', '~1')).join('/') : i.pointer));
  return { ready: Math.max(0, checked - broken.size), checked };
}
