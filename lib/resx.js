import { decodeXml } from './xml.js';
// Reads .NET's "Resources.tr.resx" files.
const token = /<!--[\s\S]*?-->|<data\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/data\s*>)/g;
const attribute = (text, name) => { const [, a, b] = new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(text) ?? []; return a ?? b; };

export const encodeResx = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const encodeResxName = key => encodeResx(key).replace(/"/g, '&quot;');
export const holdsResources = text => /<root\b[\s\S]*<data\b/.test(text);

/** Returns nodes like { type, value, items, offset }. Images, sizes and other objects are left out. */
export function parseResx(text, fail) {
  const items = new Map(), duplicates = [];
  const root = /<root\b[^>]*>/.exec(text);
  if (!root) fail(0, 'Expected <root>');
  if (!/<\/root\s*>\s*$|\/>\s*$/.test(text)) fail(root.index, 'Unclosed <root>');
  let last = root.index + root[0].length;
  const rest = (from, to) => { const open = /<data\b/.exec(text.slice(from, to).replace(/<!--[\s\S]*?-->/g, found => ' '.repeat(found.length))); if (open) fail(from + open.index, 'Unclosed <data>'); };
  // The schema in front of the texts has no <data> elements, only a description of them.
  for (const match of text.matchAll(token)) {
    if (match[0].startsWith('<!--')) continue;
    rest(last, match.index);
    last = match.index + match[0].length;
    const key = attribute(match[1], 'name');
    if (key === undefined) fail(match.index, 'Expected a name');
    const name = decodeXml(key);
    // Windows Forms keeps the layout of a window beside its texts, as in ">>button1.Name" and "$this.Icon".
    if (attribute(match[1], 'type') !== undefined || attribute(match[1], 'mimetype') !== undefined || name.startsWith('>>')) continue;
    const value = /<value\s*(?:\/>|(?:\s[^>]*)?>([\s\S]*?)<\/value\s*>)/.exec(match[2] ?? '');
    if (!value) continue;
    const raw = value[1] ?? '', from = value[1] === undefined ? undefined : match.index + match[0].indexOf('>') + 1 + value.index + value[0].indexOf('>') + 1;
    const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(raw);
    if (!cdata && /<(?!!--)/.test(raw)) fail(match.index, 'Expected a text for ' + JSON.stringify(name));
    const node = { type: 'string', value: cdata ? cdata[1] : decodeXml(raw).replaceAll('\r\n', '\n'), offset: match.index, ...(from !== undefined && !cdata && { span: [from, from + raw.length] }), close: last };
    if (items.has(name)) duplicates.push({ key: name, first: items.get(name), again: node });
    items.set(name, node);
  }
  rest(last, text.length);
  const bare = text.replace(/<!--[\s\S]*?-->/g, ''), closed = (bare.match(/<\/data\s*>/g) ?? []).length;
  if (closed !== (bare.match(/<data\b(?:[^>"']|"[^"]*"|'[^']*')*?>/g) ?? []).filter(open => !open.endsWith('/>')).length) fail(last, 'Unexpected </data>');
  return { type: 'object', items, duplicates, offset: 0, inside: root.index + root[0].length, end: text.lastIndexOf('</root') };
}
