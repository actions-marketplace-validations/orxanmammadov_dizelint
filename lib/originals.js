import { catalogPairs } from './xcstrings.js';
import { describePo } from './po.js';
import { describeXliff } from './xliff.js';
import { knownLanguage, languageOf } from './pairs.js';
import { localeOf } from './plurals.js';

const normal = value => value?.toLowerCase().replaceAll('_', '-');
// "sr@latin" and "ca@valencia" are kinds of Serbian and Catalan.
const plain = value => { const tag = value?.replace(/[@.].*$/, '').replaceAll('_', '-'); return tag && knownLanguage(tag) ? languageOf(tag) : undefined; };

/**
 * Pairs for the files that bring their original texts along: .po, .xliff and .xcstrings. Source and target are then the same file.
 * If the originals are only names such as "cart.title", the file of the source language has the texts.
 * "files" is [[path, text]]. Returns { pairs, skipped: [[path, reason]] }.
 */
export function ownPairs(files, language = 'en') {
  const pairs = [], skipped = [], named = [], texts = new Map();
  for (const [path, text] of files) {
    if (/\.xcstrings$/i.test(path)) {
      try { pairs.push(...catalogPairs(path, text)); } catch (error) { skipped.push([path, error.message.split(' — ').at(-1)]); }
      continue;
    }
    // Crowdin's in-context files hold marks for its editor in place of translations.
    if ((text.match(/crwdns\d/g)?.length ?? 0) > 20) continue;
    let about = {};
    const fromPath = localeOf(path) ?? plain(path.split('/').at(-1).replace(/\.\w+$/, '')) ?? path.split('/').slice(-4, -1).reverse().map(plain).find(Boolean);
    // The check reports what is wrong with an unreadable file.
    try { about = /\.po$/i.test(path) ? describePo(text) : describeXliff(text); } catch { if (fromPath) pairs.push({ source: path, target: path, locale: fromPath, sourceLocale: language }); continue; }
    const locale = fromPath ?? plain(about.language), sourceLocale = plain(about.source) ?? language;
    if (!locale || !about.texts || about.translated === 0) continue;
    const original = normal(locale) === normal(sourceLocale) || normal(locale) === normal(language) || normal(locale) === normal(language) + '-us';
    // The same path for all languages.
    const place = path.split(/([/.])/).map(part => part.split(/(?<=[a-z]{3,})[_-](?=[a-z]{2}(?:[_-][A-Z]{2})?$)/).map(word => normal(plain(word)) === normal(locale) ? '*' : word).join('_')).join('');
    if (original) { if (about.keys) texts.set(place, path); } else named.push({ path, locale, sourceLocale, place, keys: about.keys });
  }
  for (const { path, locale, sourceLocale, place, keys } of named) pairs.push({ source: (keys && texts.get(place)) || path, target: path, locale, sourceLocale });
  return { pairs, skipped };
}
