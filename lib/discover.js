import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, sep } from 'node:path';
import { formatOf, holdsCatalog } from './check.js';
import { hasOriginals, isCatalogPath, pairCatalogs } from './pairs.js';
import { ownPairs } from './originals.js';
import { decode } from './encoding.js';

export { absentFile, pairCatalogs } from './pairs.js';

/** List .json, .arb, .js, .ts, .php, .yml, .strings, .stringsdict, .xcstrings, .po, .xliff, .properties, .resx and Android .xml files below a folder. Hidden folders, installed packages and symbolic links are skipped. */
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
    } else if (entry.isFile() && isCatalogPath(path)) files.push(path);
  }
  return files;
}

/** Find the catalogs of a folder. Paths use "/" on every system, so reports stay comparable. */
export function discover(folder, language = 'en', { shown = folder, ignored = () => false } = {}) {
  const full = file => posix.join(shown.split(sep).join('/'), file);
  const hidden = file => ignored(full(file));
  const files = catalogFiles(folder, hidden), found = pairCatalogs(files, language);
  // PHP and JavaScript files that hold code, or only include another file, are not catalogs. Neither are property lists.
  const data = new Map();
  const isCatalog = file => {
    if (!['php', 'js', 'strings', 'xml', 'resx'].includes(formatOf(file))) return true;
    if (!data.has(file)) data.set(file, holdsCatalog(readFileSync(join(folder, file), 'utf8'), formatOf(file)));
    return data.get(file);
  };
  const skipped = new Map(found.unknown.map(file => [file, 'unknown language code']));
  const pairs = found.pairs.filter(pair => {
    if (pair.absent && hidden(pair.target)) return false;
    const code = [pair.source, ...(pair.absent ? [] : [pair.target])].find(file => !isCatalog(file));
    // Colors and sizes are ordinary neighbours of Android texts.
    if (code && !['xml', 'resx'].includes(formatOf(code))) skipped.set(code, formatOf(code) === 'php' ? 'no PHP array to read' : formatOf(code) === 'strings' ? 'a property list' : 'no exported object to read');
    return !code;
  });
  const own = ownPairs(files.filter(hasOriginals).flatMap(file => {
    try { return [[file, decode(readFileSync(join(folder, file)), formatOf(file)).text]]; }
    catch { skipped.set(file, 'not in UTF-8'); return []; }
  }), language);
  pairs.push(...own.pairs);
  for (const [file, reason] of own.skipped) skipped.set(file, reason);
  if (!pairs.length) throw new Error('No ' + language + ' catalog with translations in ' + folder);
  return {
    pairs: pairs.map(pair => ({ ...pair, source: full(pair.source), target: full(pair.target) })),
    skipped: [...skipped].map(([file, reason]) => ({ file: full(file), reason }))
  };
}
