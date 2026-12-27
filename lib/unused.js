import { removeExtra, write, ManualEdit } from './write.js';

const plural = /[_.](?:zero|one|two|few|many|other|plural|\d+)$/;
const same = (a, b) => b.length <= a.length && b.every((key, i) => String(key) === String(a[i]));

/** The texts of a source that nothing uses. "whole" are the paths that can go completely, "texts" the single texts. */
export function findUnused(source, node, uses, chosen = () => true) {
  let total = 0;
  const texts = [];
  const single = /\.xcstrings$/i.test(source);
  function walk(node, path) {
    const inside = single && path.length ? [] : [...node.items ?? []];
    if (!inside.length) {
      total++;
      if (uses.use(path, source) !== undefined || !chosen(path, source)) return [];
      texts.push({ path, line: node.line, value: node.type === 'string' ? node.value : '' });
      return [path];
    }
    const found = inside.map(([key, child]) => walk(child, [...path, key]));
    // A list keeps its order, so it goes as a whole or stays.
    const all = found.every((paths, i) => paths.length === 1 && paths[0].length === path.length + 1 && String(paths[0].at(-1)) === String(inside[i][0]));
    if (node.type === 'array' && !all) return [];
    return all && path.length ? [path] : found.flat();
  }
  const whole = uses.isData(source, node) ? [] : walk(node, []);
  return { source, total, whole, texts: texts.filter(text => whole.some(path => same(text.path, path))) };
}

/** How many translations of these texts does this file have? */
export function countTranslations(node, whole) {
  const leaves = node => node.items?.size ? [...node.items.values()].reduce((sum, child) => sum + leaves(child), 0) : 1;
  return whole.reduce((sum, path) => {
    const found = path.reduce((at, key) => at?.items?.get(key) ?? at?.items?.get(String(key)), node);
    return sum + (found ? leaves(found) : 0);
  }, 0);
}

/** Take the texts out of the source. Returns the new text and the paths that need a hand. */
export function removeFromSource(text, options, whole) {
  const left = [], removed = [];
  // The last one first, so that the places in lists stay right.
  for (const path of [...whole].reverse()) {
    try { text = write(text, text, options, path); removed.push(path); }
    catch (error) { if (!(error instanceof ManualEdit)) throw error; left.push(path); }
  }
  return { text, removed, left };
}

/** Take the same texts out of a translation, with plural forms that only this language has. */
export function removeFromTarget(source, text, options, removed) {
  const base = path => path.join('\0').replace(plural, '');
  const gone = new Set(removed.map(base));
  return removeExtra(source, text, options, issues => issues.filter(issue => removed.some(path => same(issue.path, path)) || gone.has(base(issue.path))));
}

/** Does the code use so few texts that most of it has to be somewhere else? */
export function mostUnused(found) {
  const total = found.reduce((sum, one) => sum + one.total, 0), count = found.reduce((sum, one) => sum + one.texts.length, 0);
  return total > 20 && count > total * 0.6;
}
