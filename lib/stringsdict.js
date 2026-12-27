import { compose } from './composed.js';
import { decodeXml } from './xml.js';

// Reads Apple's "tr.lproj/Localizable.stringsdict": a property list with the plural forms of each text.
const token = /<!--[\s\S]*?-->|<[?!][^>]*>|\s+|<(key|string)>([^<]*)<\/\1>|<(\/?)(dict|plist)(?:\s[^>]*)?>|<(key|string|dict)\s*\/>/yu;

/** Returns nodes like { type, value, items, offset }. Calls fail(offset, message) on unsupported input. */
export function parseStringsDict(text, fail) {
  let at = text.startsWith('\uFEFF') ? 1 : 0;
  function read() {
    while (at < text.length) {
      const start = at;
      token.lastIndex = at;
      const match = token.exec(text);
      if (!match) fail(start, 'Expected <key>, <string> or <dict>');
      at = token.lastIndex;
      const [raw, name, value, closing, group, empty] = match;
      if (name) {
        const from = start + name.length + 2;
        return { name, value: decodeXml(value), start, span: [from, from + value.length] };
      }
      if (empty) return empty === 'dict' ? { name: 'dict', start, empty: true } : { name: empty, value: '', start };
      if (group) return { name: closing + group, start, raw };
    }
    return null;
  }
  function dict(open, depth) {
    const entries = new Map(), repeated = [];
    if (depth > 100) fail(open.start, 'Maximum depth is 100');
    if (!open.empty) for (;;) {
      const key = read();
      if (key?.name === '/dict') { open.end = key.start; break; }
      if (key?.name !== 'key') fail(key?.start ?? open.start, key ? 'Expected <key>' : 'Unclosed <dict>');
      const value = read();
      if (value?.name !== 'string' && value?.name !== 'dict') fail(key.start, 'Expected a value for ' + JSON.stringify(key.value));
      const node = value.name === 'dict' ? { ...dict(value, depth + 1), start: key.start } : { ...value, start: key.start };
      if (entries.has(key.value)) repeated.push([key.value, entries.get(key.value), node]);
      entries.set(key.value, node);
    }
    return { entries, repeated };
  }

  if (read()?.name !== 'plist') fail(0, 'Expected <plist>');
  const root = read();
  if (root?.name !== 'dict') fail(root?.start ?? 0, 'Expected <dict>');
  const tree = dict(root, 0), end = read(), after = end && read();
  if (end?.name !== '/plist' || after) fail(after?.start ?? end?.start ?? text.length, 'Expected </plist> at the end');
  function message({ entries, start }) {
    const text = entries?.get('NSStringLocalizedFormatKey');
    // Texts for a screen width have no variables.
    if (text?.value === undefined) return { type: 'expression', offset: start };
    const variables = new Map();
    for (const [name, variable] of entries) {
      if (!variable.entries) continue;
      const forms = new Map([...variable.entries].filter(([key, form]) => !key.startsWith('NS') && form.value !== undefined)
        .map(([key, form]) => [key, { type: 'string', value: form.value, offset: form.start, span: form.span }]));
      const spec = variable.entries.get('NSStringFormatValueTypeKey')?.value?.replace(/^%/, '') || 'd';
      if (forms.size) variables.set(name, { forms, offset: variable.start, spec, number: '%' + spec });
    }
    return variables.size ? compose(text.value, variables, start) : { type: 'string', value: text.value, offset: start, span: text.span };
  }
  return { type: 'object', offset: 0, end: root.end, items: new Map([...tree.entries].map(([key, node]) => [key, message(node)])),
    duplicates: tree.repeated.map(([key, first, again]) => ({ key, first: message(first), again: message(again) })) };
}

/** Write a message with plural forms. "model" is the node of the source, "unit" one step of indentation. */
export function encodePlurals(key, { text, variables }, model, indent, unit, eol) {
  const pair = (name, value) => ['<key>' + encodeXmlText(name) + '</key>', '<string>' + encodeXmlText(value) + '</string>'];
  const nested = lines => ['<dict>', ...lines.map(line => unit + line), '</dict>'];
  return ['<key>' + encodeXmlText(key) + '</key>', ...nested([...pair('NSStringLocalizedFormatKey', text),
    ...Object.entries(variables).flatMap(([name, forms]) => ['<key>' + encodeXmlText(name) + '</key>', ...nested([
      ...pair('NSStringFormatSpecTypeKey', 'NSStringPluralRuleType'), ...pair('NSStringFormatValueTypeKey', model.items.get(name).spec),
      ...Object.entries(forms).flatMap(([category, value]) => pair(category, value))])])])].join(eol + indent);
}

export const encodeXmlText = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
