import { pointer } from './check.js';
import { pluralKey } from './plurals.js';

// Different ways to say the same thing in English, the usual source language. Words that can change the
// meaning, such as "not", "from", "all" or "will", must never be in these lists.
const phrases = [
  [/\be-mail/g, 'email'], [/\b(?:can not|can't|cannot|could not|couldn't|unable to|was unable to|failed to)\b/g, 'cannot'], [/n't\b/g, ' not'],
  [/\b(it|that|there|what|here)'s\b/g, '$1 is'], [/\b(you|we|they)'re\b/g, '$1 are'], [/\b(\w+)'ll\b/g, '$1 will'],
  [/\b(?:would you like|do you want|do you wish) to\b/g, 'want to'], [/\bare you sure(?: that)?(?: you)?(?: really)? (?:want|wish|would like) to\b/g, 'are you sure to'],
  [/\b(?:sign|log)(?:ged)?[ -]?(?:in|on)\b/g, 'login'], [/\b(?:sign|log)(?:ged)?[ -]?(?:out|off)\b/g, 'logout'], [/\bin order to\b/g, 'to']
];
const alike = { preference: 'setting', preferences: 'settings', picture: 'image', pictures: 'images', photo: 'image', photos: 'images', choose: 'select', pick: 'select', begin: 'start', display: 'show', sent: 'send', colour: 'color' };
const filler = new Set(['a', 'an', 'the', 'please', 'simply', 'successfully', 'currently', 'just']);

// The words of a text without its variables, tags, punctuation, case and common paraphrases.
export function wordsOf(text) {
  let plain = text.normalize('NFKC').toLowerCase().replaceAll('’', "'")
    .replace(/<[^<>]*>|\$?\{+\s*[^{},\s]*\s*\}+|%\([^)]*\)[a-z]|%(?:\d+\$)?[-+ 0#,]*[\d.]*(?:l{0,2}[dufisxc]|@)|(?<![\p{L}\p{N}]):[a-z]\w*/gu, ' ');
  for (const [pattern, same] of phrases) plain = plain.replace(pattern, same);
  const words = plain.replaceAll("'", '').match(/[\p{L}\p{N}]+/gu) ?? [];
  const rest = words.filter(word => !filler.has(word)).map(word => Object.hasOwn(alike, word) ? alike[word] : word);
  return rest.length ? rest : words;
}

// One wrong, missing or swapped letter in a longer word.
function slip(a, b) {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let start = 0, end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const from = a.slice(start, a.length - end), to = b.slice(start, b.length - end);
  return from.length <= 1 && to.length <= 1 || from.length === 2 && from[0] === to[1] && from[1] === to[0];
}

/** Did the wording change, and not only its spelling, punctuation, variables or a common paraphrase? */
export function reworded(before, after) {
  if (before === after) return false;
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
 * Follow the texts of a source back through its earlier versions, for places without Git.
 * Call add(tree, id) from new to old. "changes" maps the nodes of the source to { before, id }, where "id" is the version that brought the wording of today.
 */
export function followSource(source) {
  const changes = new Map();
  let open = [...leaves(source)].map(({ path, node }) => ({ path, node, last: node.value })), newer;
  return {
    changes,
    add(tree, id) {
      open = open.filter(item => {
        const text = sourceOf(tree, item.path)?.value;
        // Without an older text the key is new.
        if (text === undefined || !wordsOf(text).length) return false;
        if (text === item.last) return true;
        item.last = text;
        const differs = reworded(text, item.node.value);
        // A text that went back to its earlier wording may still fit.
        if (!differs && changes.has(item.node)) return changes.delete(item.node) && false;
        if (differs && !changes.has(item.node)) {
          if (newer === undefined) return false;
          changes.set(item.node, { before: text, id: newer });
        }
        return true;
      });
      newer = id;
    }
  };
}

/** The translations whose source text changed: [{ path, node, current, before, id }]. They still have to be compared with their text of that time. */
export function suspects(source, target, changes) {
  const found = [];
  for (const { path, node } of leaves(target)) {
    const current = sourceOf(source, path), change = current && changes.get(current);
    // The source may have held this translation by mistake.
    if (change && change.before !== node.value && wordsOf(node.value).length && reworded(node.value, current.value)) found.push({ path, node, current, ...change });
  }
  return found;
}

/**
 * Keep the suspects whose translation has not changed since. "order" lists the versions from new to old, "load" returns the translation
 * just before a version, or null. One change can update the source and its translation together. An old text that equals the one of today was there in between too, so a few versions answer for all.
 */
export async function unchangedSince(items, order, load) {
  const place = new Map(order.map((id, i) => [id, i])), kept = new Set();
  async function split(items) {
    if (!items.length) return;
    const ids = [...new Set(items.map(item => item.id))].sort((a, b) => place.get(a) - place.get(b)), id = ids[ids.length >> 1], at = place.get(id);
    const tree = await load(id), newer = [], older = [];
    for (const item of items) {
      const own = place.get(item.id), same = !!tree && item.path.reduce((node, key) => node?.items?.get(key), tree)?.value === item.node.value;
      if (same && own <= at) kept.add(item);
      else if (same) older.push(item);
      else if (own < at) newer.push(item);
    }
    await split(newer);
    await split(older);
  }
  await split(items);
  return items.filter(item => kept.has(item));
}

/**
 * Read a file that only some of "count" versions changed. Versions between two equal ones are taken as equal too.
 * Returns [[index, text]] in order, with null for a version without the file.
 */
export async function differentVersions(count, load) {
  const texts = new Map();
  const read = async i => { if (!texts.has(i)) texts.set(i, await load(i)); return texts.get(i); };
  async function split(from, to) {
    if (to - from < 2 || texts.get(from) === texts.get(to)) return;
    const middle = (from + to) >> 1;
    await read(middle);
    await Promise.all([split(from, middle), split(middle, to)]);
  }
  if (count) {
    await Promise.all([read(0), read(count - 1)]);
    await split(0, count - 1);
  }
  return [...texts].sort((a, b) => a[0] - b[0]);
}
