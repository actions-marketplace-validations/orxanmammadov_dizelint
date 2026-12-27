import { applyEdits, modify, parseTree } from 'jsonc-parser';

export function valueAt(root, path) {
  for (const key of path) {
    if (root == null || !Object.hasOwn(root, key)) return undefined;
    root = root[key];
  }
  return root;
}

// Operate only on the chosen JSON span. Re-serializing the whole catalog
// would change ordering, whitespace and potentially large integer values.
// A repeated key hides its earlier values, so only the last one may change.
function nodeAt(node, path) {
  for (const key of path) {
    node = node?.type === 'array' ? node.children[key]
      : node?.children?.findLast(property => property.children[0].value === key)?.children[1];
  }
  return node;
}

// Take a key out together with its line, so that the lines around it stay as they are.
function without(input, path) {
  const parent = nodeAt(parseTree(input), path.slice(0, -1));
  if (parent?.type !== 'object') return undefined;
  const all = parent.children, places = all.filter(property => property.children[0].value === path.at(-1)), i = all.indexOf(places[0]);
  if (places.length !== 1) return undefined;
  const end = node => node.offset + node.length;
  const [from, to] = all[i + 1] ? [all[i].offset, all[i + 1].offset] : i ? [end(all[i - 1]), end(all[i])] : [parent.offset + 1, end(parent) - 1];
  return input.slice(0, from) + input.slice(to);
}

export function edit(text, path, value) {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const input = text.slice(bom.length);
  const indent = input.match(/\n([ \t]+)"/)?.[1] ?? '  ';
  const formattingOptions = {
    insertSpaces: !indent.includes('\t'), tabSize: indent.length,
    eol: input.includes('\r\n') ? '\r\n' : '\n'
  };
  let parent = JSON.parse(input);
  for (const key of path) {
    if (typeof key === 'number' && key > (parent?.length ?? 0)) throw new Error('array-order');
    parent = valueAt(parent, [key]);
  }
  const formatting = parent === undefined && value !== undefined ? { formattingOptions } : {};
  const existing = typeof value === 'string' ? nodeAt(parseTree(input), path) : undefined;
  const output = existing?.type === 'string'
    ? input.slice(0, existing.offset) + JSON.stringify(value) + input.slice(existing.offset + existing.length)
    : (value === undefined ? without(input, path) : undefined) ?? applyEdits(input, modify(input, path, value, formatting));
  const parsed = JSON.parse(output);
  if (value !== undefined && JSON.stringify(valueAt(parsed, path)) !== JSON.stringify(value)) throw new Error('edit-failed');
  return bom + output;
}
