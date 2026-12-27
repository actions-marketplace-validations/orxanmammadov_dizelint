import { isAlias, isMap, isScalar, isSeq, LineCounter, parseAllDocuments } from 'yaml';

const MAX_NODES = 1_000_000;

/**
 * Read one YAML document as nodes like { type, value, items, offset }. Every plain
 * value becomes a string: a translator may well write 'yes' where the source has yes.
 */
export function parseYaml(text, fail) {
  const documents = parseAllDocuments(text, { lineCounter: new LineCounter(), prettyErrors: false, logLevel: 'silent', merge: true, uniqueKeys: false });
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
    return { type: 'string', value: value === null || value === undefined ? '' : typeof value === 'string' ? value : node.source ?? String(value), offset, ...(node?.range && { span: node.range.slice(0, 2) }) };
  }
  const isAliasValue = node => isAlias(node) || isMap(node) || (isSeq(node) && node.items.every(item => isAlias(item) || isMap(item)));
  const root = document.contents === null ? { type: 'object', items: new Map(), offset: 0 } : read(document.contents, 0, 0);
  if (root.type !== 'object') fail(0, 'Expected a YAML mapping');
  return root;
}
