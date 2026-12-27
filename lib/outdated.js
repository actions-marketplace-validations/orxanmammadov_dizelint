import { pointer } from './check.js';
import { pluralKey } from './plurals.js';

// The words of a text without its variables, tags, punctuation and case.
const filler = new Set(['a', 'an', 'the', 'please']);
export const wordsOf = text => text.normalize('NFKC').toLowerCase()
  .replace(/<[^<>]*>|\$?\{+\s*[^{},\s]*\s*\}+|%\([^)]*\)[a-z]|%(?:\d+\$)?[-+ 0#,]*[\d.]*(?:l{0,2}[dufisxc]|@)|(?<![\p{L}\p{N}]):[a-z]\w*/gu, ' ')
  .replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu)?.filter(word => !filler.has(word)) ?? [];

// One wrong, missing or swapped letter in a longer word.
function slip(a, b) {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let start = 0, end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const from = a.slice(start, a.length - end), to = b.slice(start, b.length - end);
  return from.length <= 1 && to.length <= 1 || from.length === 2 && from[0] === to[1] && from[1] === to[0];
}

/** Did the wording change, and not only its spelling, punctuation or variables? */
export function reworded(before, after) {
  const a = wordsOf(before), b = wordsOf(after);
  if (a.join('') === b.join('')) return false;
  return a.length !== b.length || a.some((word, i) => word !== b[i] && !slip(word, b[i]));
}

/** Every text of a catalog as { path, node }. */
export function* leaves(node, path = []) {
  if (node.items) for (const [key, child] of node.items) yield* leaves(child, [...path, key]);
  else if (node.type === 'string') yield { path, node };
}

// The source text for a translation. "few" has no English counterpart, so it belongs to "other".
export function sourceOf(tree, path) {
  let node = tree;
  for (const key of path) {
    if (node.type === 'string') break;
    const next = node.items?.get(key);
    if (!next) {
      const plural = node.items && typeof key === 'string' && pluralKey(node.items, key);
      node = plural ? plural.other : undefined;
      break;
    }
    node = next;
  }
  if (node?.items) node = node.items.get('other');
  return node?.type === 'string' ? node : undefined;
}

/** A finding for a translation that was written for an earlier source text. */
export const outdated = (path, node, current, before, since) => ({
  code: 'outdated', severity: 'warning', path, pointer: pointer(path), line: node.line, sourceLine: current.line,
  sourceType: 'string', targetType: 'string', before, after: current.value, ...(since && { since })
});

/** Split two texts into words and mark those that only one of them has: [before, after] with parts like { text, changed }. */
export function wordDiff(before, after) {
  const [a, b] = [before, after].map(text => text.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []);
  const plain = [[{ text: before, changed: false }], [{ text: after, changed: false }]];
  if (a.length * b.length > 1e6) return plain;
  const size = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    size[i][j] = a[i] === b[j] ? size[i + 1][j + 1] + 1 : Math.max(size[i + 1][j], size[i][j + 1]);
  const parts = [[], []];
  const add = (side, text, changed) => {
    const last = parts[side].at(-1);
    if (last?.changed === changed) last.text += text;
    else parts[side].push({ text, changed });
  };
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) { add(0, a[i++], false); add(1, b[j++], false); }
    else if (j >= b.length || (i < a.length && size[i + 1][j] >= size[i][j + 1])) add(0, a[i++], true);
    else add(1, b[j++], true);
  }
  return parts;
}

/**
 * Find changed source texts from earlier versions alone, for places without Git.
 * "versions" are source trees from new to old. Returns the texts with the index of the version that changed them.
 */
export function changedTexts(source, target, versions) {
  const found = [];
  for (const { path, node } of leaves(target)) {
    const current = sourceOf(source, path);
    if (!current || !wordsOf(node.value).length) continue;
    const texts = versions.map(tree => tree && sourceOf(tree, path)?.value);
    const at = texts.findIndex(text => text === undefined || (text !== null && reworded(text, current.value)));
    // Without an older text the key is new.
    if (at < 1 || texts[at] === undefined || !reworded(node.value, texts[at]) && !reworded(node.value, current.value)) continue;
    // A text that went back to its earlier wording may still fit.
    if (texts.slice(at + 1).some(text => typeof text === 'string' && !reworded(text, current.value))) continue;
    // The source once held this translation by mistake.
    if (texts[at] === node.value) continue;
    found.push({ path, node, current, before: texts[at], at: at - 1 });
  }
  return found;
}
