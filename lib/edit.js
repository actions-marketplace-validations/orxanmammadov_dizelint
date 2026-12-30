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

// Everything behind a place moves, and the groups around it grow.
function shift(node, at, by) {
  if (node.offset >= at) { node.offset += by; for (const child of node.children ?? []) shift(child, at, by); }
  else if (node.offset + node.length >= at) { node.length += by; for (const child of node.children ?? []) shift(child, at, by); }
}

/**
 * The same as edit() for one text after the other, without reading the file again for each of them.
 * "items" are [path, value] with texts. Returns { text, failed: Map of index to error }.
 */
export function editAll(text, items) {
  const failed = new Map(), start = text;
  let root, indent;
  // How the last new text of a group was written, if nothing else changed with it.
  let models = new Map();
  const slow = (path, value) => {
    const before = text, id = JSON.stringify(path.slice(0, -1)), group = root && nodeAt(root, path.slice(0, -1)), last = group?.type === 'object' ? group.children.at(-1) : undefined;
    text = edit(text, path, value);
    root = undefined;
    models.delete(id);
    if (!last) return;
    const end = last.offset + last.length, grown = text.length - before.length, own = JSON.stringify(path.at(-1)) + ': ' + JSON.stringify(value), added = text.slice(end, end + grown);
    if (added.startsWith(',') && added.endsWith(own) && text.slice(0, end) === before.slice(0, end) && text.slice(end + grown) === before.slice(end)) models.set(id, added.slice(0, -own.length));
  };
  for (const [i, [path, value]] of items.entries()) {
    try {
      const known = typeof value === 'string' && path.every(key => typeof key === 'string') && !text.startsWith('\uFEFF');
      if (known) root ??= parseTree(text);
      const group = known ? nodeAt(root, path.slice(0, -1)) : undefined;
      if (group?.type !== 'object') { slow(path, value); continue; }
      const key = path.at(-1), old = nodeAt(group, [key]), model = models.get(JSON.stringify(path.slice(0, -1))), written = JSON.stringify(value);
      if (old?.type === 'string') {
        const { offset, length } = old;
        text = text.slice(0, offset) + written + text.slice(offset + length);
        shift(root, offset + length, written.length - length);
        old.value = value;
        old.offset = offset;
        old.length = written.length;
      } else if (!old && model !== undefined && group.children.length) {
        const last = group.children.at(-1), at = last.offset + last.length, name = JSON.stringify(key), added = model + name + ': ' + written;
        text = text.slice(0, at) + added + text.slice(at);
        const own = at + model.length, ends = [];
        // What ends here stays as it is, and only the groups around it grow.
        for (let node = last; node; node = node.children?.at(-1)) if (node.offset + node.length === at) ends.push([node, node.length]);
        shift(root, at, added.length);
        for (const [node, length] of ends) node.length = length;
        group.children.push({ type: 'property', offset: own, length: added.length - model.length, children: [{ type: 'string', offset: own, length: name.length, value: key }, { type: 'string', offset: own + name.length + 2, length: written.length, value }] });
      } else slow(path, value);
    } catch (error) { failed.set(i, error); root = undefined; }
  }
  const read = JSON.parse(text.replace(/^\uFEFF/, '')), last = new Map(items.map(([path], i) => [JSON.stringify(path), i]));
  if (items.every(([path, value], i) => failed.has(i) || last.get(JSON.stringify(path)) !== i || valueAt(read, path) === value)) return { text, failed };
  // Never expected, but one after the other is always right.
  text = start;
  failed.clear();
  for (const [i, [path, value]] of items.entries()) try { text = edit(text, path, value); } catch (error) { failed.set(i, error); }
  return { text, failed };
}
