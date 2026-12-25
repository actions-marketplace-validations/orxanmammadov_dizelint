import { applyEdits, modify } from 'jsonc-parser';

export function valueAt(root, path) {
  for (const key of path) {
    if (root == null || !Object.hasOwn(root, key)) return undefined;
    root = root[key];
  }
  return root;
}

// Operate only on the chosen JSON span. Re-serializing the whole catalog
// would change ordering, whitespace and potentially large integer values.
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
  const formatting = parent === undefined || value === undefined ? { formattingOptions } : {};
  const output = applyEdits(input, modify(input, path, value, formatting));
  const parsed = JSON.parse(output);
  if (value !== undefined && valueAt(parsed, path) !== value) throw new Error('edit-failed');
  return bom + output;
}
