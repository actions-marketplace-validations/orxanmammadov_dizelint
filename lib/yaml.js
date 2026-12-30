import { isAlias, isMap, isScalar, isSeq, LineCounter, parseAllDocuments } from 'yaml';
import { quoted, readLines } from './yaml-lines.js';

const MAX_NODES = 1_000_000;
const options = () => ({ lineCounter: new LineCounter(), prettyErrors: false, logLevel: 'silent', merge: true, uniqueKeys: false });

// Ruby reads a quoted text whose next lines are not further in than its key. The standard does not allow that.
// These signs stand for the line end and the spaces after it, so that every place in the file stays the same.
const LINE = '\uE001', SPACE = '\uE000';
function joinLines(text) {
  const start = /^( *)(?:- +)?[^\s#'"-][^:\n]*:[ \t]+(?=(["']))/gm;
  let result = '', done = 0;
  for (let match; (match = start.exec(text));) {
    const at = start.lastIndex, end = quoted[match[2]];
    end.lastIndex = at;
    const value = end.exec(text)?.[0];
    if (!value) continue;
    start.lastIndex = at + value.length;
    if (!value.includes('\n') || !value.split('\n').slice(1).some(line => line.trim() && /^ */.exec(line)[0].length <= match[1].length)) continue;
    result += text.slice(done, at) + value.replace(/\n[ \t]*/g, line => LINE + SPACE.repeat(line.length - 1));
    done = at + value.length;
  }
  return done ? result + text.slice(done) : null;
}
const folded = value => value.includes(LINE) ? value.replace(/[ \t\r]*(?:\uE001\uE000*\r?)+/g, all => '\n'.repeat(all.split(LINE).length - 2) || ' ') : value;

/**
 * Read one YAML document as nodes like { type, value, items, offset }. Every plain
 * value becomes a string: a translator may well write 'yes' where the source has yes.
 */
export function parseYaml(text, fail) {
  const unread = Symbol('unread');
  try {
    const node = readLines(text, (piece, start) => move(parseWhole(piece, () => { throw unread; }), start).items);
    if (node) return node;
  } catch (error) { if (error !== unread) throw error; }
  return parseWhole(text, fail);
}
// The piece starts further down in the file.
function move(node, by) {
  node.offset += by;
  if (node.span) node.span = node.span.map(at => at + by);
  for (const child of node.items?.values() ?? []) move(child, by);
  for (const { first } of node.duplicates ?? []) move(first, by);
  return node;
}

export function parseWhole(text, fail) {
  let documents = parseAllDocuments(text, options());
  if (documents.some?.(({ errors }) => errors.length) && !/[\uE000\uE001]/.test(text)) {
    const joined = joinLines(text), again = joined && parseAllDocuments(joined, options());
    if (again?.every?.(({ errors }) => !errors.length)) documents = again;
  }
  if (!documents.length) return { type: 'object', items: new Map(), offset: 0 };
  for (const { errors } of documents) if (errors.length) fail(errors[0].pos[0], errors[0].message);
  if (documents.length > 1) fail(documents[1].range[0], 'Expected one YAML document');
  const [document] = documents;
  let nodes = 0;

  function read(node, offset, depth) {
    // Aliases can repeat each other into billions of nodes.
    if (++nodes > MAX_NODES) fail(offset, 'Too many YAML nodes');
    if (depth > 100) fail(offset, 'Maximum depth is 100');
    if (isAlias(node)) {
      const target = node.resolve(document);
      if (!target) fail(offset, 'Unknown alias ' + node.source);
      return read(target, offset, depth + 1);
    }
    if (isMap(node)) {
      const items = new Map(), merged = new Map(), duplicates = [];
      for (const { key, value } of node.items) {
        const start = key?.range?.[0] ?? offset;
        const child = read(value, start, depth + 1);
        if (isScalar(key) && (key.value === '<<' || typeof key.value === 'symbol') && isAliasValue(value)) {
          const parts = child.type === 'array' ? [...child.items.values()] : [child];
          for (const part of parts) for (const [k, v] of part.items ?? []) if (!merged.has(k)) merged.set(k, { ...v, offset: start });
        } else {
          const name = isScalar(key) ? key.source ?? String(key.value ?? '') : String(key);
          if (items.has(name)) duplicates.push({ key: name, first: items.get(name), again: child });
          items.set(name, child);
        }
      }
      for (const [k, v] of merged) if (!items.has(k)) items.set(k, v);
      return { type: 'object', items, offset, duplicates };
    }
    if (isSeq(node)) {
      return { type: 'array', offset, items: new Map(node.items.map((item, i) => [i, read(item, item?.range?.[0] ?? offset, depth + 1)])) };
    }
    const value = node?.value;
    // "key:" without a value is an empty translation.
    return { type: 'string', value: value === null || value === undefined ? '' : typeof value === 'string' ? folded(value) : node.source ?? String(value), offset, ...(node?.range && { span: node.range.slice(0, 2) }) };
  }
  const isAliasValue = node => isAlias(node) || isMap(node) || (isSeq(node) && node.items.every(item => isAlias(item) || isMap(item)));
  const root = document.contents === null ? { type: 'object', items: new Map(), offset: 0 } : read(document.contents, 0, 0);
  if (root.type !== 'object') fail(0, 'Expected a YAML mapping');
  return root;
}
