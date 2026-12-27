// Reads Android's "values/strings.xml" files. Markup inside a text stays as it is written.
const NO_RESOURCES = 'Expected <resources>';
const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<(\/?)([\p{L}_][\p{L}\p{N}_.:-]*)((?:\s+[^\s=<>/]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/yu;
const attribute = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const named = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const escapes = { n: '\n', t: '\t' };

const decode = text => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (raw, hex, digits, name) => {
  const code = hex ? parseInt(hex, 16) : digits ? parseInt(digits, 10) : undefined;
  return code === undefined ? named[name] ?? raw : code <= 0x10ffff ? String.fromCodePoint(code) : raw;
});

// Android joins spaces, except inside quotes, and has its own escapes.
function resolve(text) {
  let result = '', quoted = false, kept = 0;
  for (const [part, escaped, unicode, space] of text.matchAll(/\\(?:u([\da-f]{4})|[\s\S])|(\s+)|[\s\S]/giu)
    .map(([raw, code, gap]) => [raw, raw[0] === '\\' && raw.length > 1, code, gap])) {
    if (unicode) result += String.fromCharCode(parseInt(unicode, 16));
    else if (escaped) result += /\s/.test(part[1]) ? ' ' : escapes[part[1]] ?? part.slice(1);
    else if (part === '"') { quoted = !quoted; kept = result.length; continue; }
    else if (space && !quoted) { if (result.length > kept && result.endsWith(' ')) continue; result += result ? ' ' : ''; continue; }
    else result += part;
    kept = result.length;
  }
  return result.slice(0, kept) + (quoted ? '' : result.slice(kept).trimEnd());
}

/** Write a text for Android. The caller reads it back, as markup and "&lt;" look the same afterwards. */
export function encodeXml(value, markup) {
  const text = value.replace(/&/g, '&amp;').replace(/</g, markup ? '<' : '&lt;').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\t/g, '\\t')
    .replace(markup ? /(["'])(?![^<>]*>)/g : /(["'])/g, '\\$1').replace(/^[@?]/, '\\$&');
  return /^ | $| {2}/.test(text) ? text.replace(/^ | $|(?<= ) /g, '\\u0020') : text;
}

/** Returns nodes like { type, value, items, offset }. Calls fail(offset, message) on unsupported input. */
export function parseXml(text, fail) {
  let at = 0;
  // The next tag, text or comment.
  function read() {
    if (at >= text.length) return null;
    const start = at;
    if (text[at] !== '<') {
      const end = text.indexOf('<', at);
      at = end < 0 ? text.length : end;
      const raw = text.slice(start, at);
      return { kind: 'text', raw, text: decode(raw), start };
    }
    token.lastIndex = at;
    const match = token.exec(text);
    if (!match) fail(start, 'Invalid XML');
    at = token.lastIndex;
    const [raw, cdata, closing, name, attributes, empty] = match;
    if (cdata !== undefined) return { kind: 'text', raw, text: cdata, start };
    if (!name) return { kind: 'skip', start };
    return { kind: closing ? 'close' : 'open', name, raw, start, empty: !!empty,
      attributes: Object.fromEntries([...attributes.matchAll(attribute)].map(([, key, a, b]) => [key, decode(a ?? b)])) };
  }

  // The text up to the closing tag, with <b> kept and <xliff:g> removed.
  function content(open) {
    const from = at, stack = [open];
    let result = '';
    if (open.empty) return { type: 'string', value: '', offset: open.start };
    for (;;) {
      const end = at, item = read();
      if (!item) fail(open.start, 'Unclosed <' + open.name + '>');
      if (item.kind === 'text') result += item.text;
      if (item.kind === 'close') {
        const top = stack.pop();
        if (top.name !== item.name) fail(top.start, 'Unclosed <' + top.name + '>');
        if (!stack.length) {
          const value = resolve(result);
          // "@string/other" repeats another text.
          if (/^\s*[@?](?:\+?\w+[:/]|null$|empty$)/.test(result)) return { type: 'expression', value, offset: open.start };
          return { type: 'string', value, offset: open.start, span: [from, end] };
        }
        if (!item.name.includes(':')) result += item.raw;
      }
      if (item.kind === 'open') {
        if (!item.name.includes(':')) result += item.raw.replace(/["']/g, '\\$&');
        if (!item.empty) stack.push(item);
        if (stack.length > 100) fail(item.start, 'Maximum depth is 100');
      }
    }
  }

  function list(open, plural) {
    const items = new Map(), duplicates = [], inside = at;
    if (!open.empty) for (;;) {
      const item = read();
      if (!item) fail(open.start, 'Unclosed <' + open.name + '>');
      if (item.kind === 'close') { if (item.name !== open.name) fail(item.start, 'Expected </' + open.name + '>'); break; }
      if (item.kind === 'text' && item.raw.trim()) fail(item.start, 'Expected <item>');
      if (item.kind !== 'open') continue;
      if (item.name !== 'item') fail(item.start, 'Expected <item>');
      const key = plural ? item.attributes.quantity : items.size;
      if (key === undefined) fail(item.start, 'Expected a quantity');
      const node = content(item);
      if (items.has(key)) duplicates.push({ key, first: items.get(key), again: node });
      items.set(key, node);
    }
    return { type: plural ? 'object' : 'array', items, duplicates, offset: open.start, ...(plural && { inside, element: 'item' }) };
  }

  if (text.startsWith('\uFEFF')) at = 1;
  let root;
  for (;;) {
    const item = read();
    if (!item || (item.kind === 'text' && item.raw.trim())) fail(0, NO_RESOURCES);
    if (item.kind !== 'open') continue;
    if (item.name !== 'resources') fail(0, NO_RESOURCES);
    root = item;
    break;
  }
  const items = new Map(), duplicates = [], kinds = new Map(), inside = at;
  if (!root.empty) for (;;) {
    const item = read();
    if (!item) fail(root.start, 'Unclosed <resources>');
    if (item.kind === 'close') { if (item.name !== 'resources') fail(item.start, 'Expected </resources>'); break; }
    // Android ignores a stray "&gt;" between two texts.
    if (item.kind !== 'open') continue;
    const { name, translatable, product, type } = item.attributes;
    const kind = item.name === 'item' && type === 'string' ? 'string' : item.name;
    if (!['string', 'plurals', 'string-array'].includes(kind)) { if (!item.empty) skip(item); continue; }
    if (!name) fail(item.start, 'Expected a name');
    const node = kind === 'string' ? content(item) : list(item, kind === 'plurals');
    if (translatable === 'false') continue;
    let key = product && product !== 'default' ? name + ' (' + product + ')' : name;
    // One name may stand for a text and for a plural.
    if (items.has(key) && kinds.get(key) !== kind) key = kind + '/' + key;
    if (items.has(key)) duplicates.push({ key, first: items.get(key), again: node });
    kinds.set(key, kind);
    items.set(key, node);
  }
  return { type: 'object', items, duplicates, offset: 0, element: 'string', ...(!root.empty && { inside }) };

  // Colors, styles and other resources.
  function skip(open) {
    for (const stack = [open]; stack.length;) {
      const item = read();
      if (!item) fail(open.start, 'Unclosed <' + open.name + '>');
      if (item.kind === 'open' && !item.empty) stack.push(item);
      if (item.kind !== 'close') continue;
      const top = stack.pop();
      if (top.name !== item.name) fail(top.start, 'Unclosed <' + top.name + '>');
    }
  }
}

/** Does this file hold texts? "values" folders have colors and sizes too. */
export const holdsStrings = text => /<(?:string|plurals|string-array)\s|<item\s[^<>]*type\s*=\s*["']string["']/.test(text);
