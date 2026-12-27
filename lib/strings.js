// Reads Apple's "tr.lproj/Localizable.strings" files: "key" = "value"; with comments in between.
const token = /\/\*[\s\S]*?\*\/|\/\/[^\r\n\u2028\u2029]*|\s+|"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'|((?:(?!\/[*/])[\w.$:\/-])+)|([=;])/yu;
const controls = { n: '\n', r: '\r', t: '\t', a: '\x07', b: '\b', f: '\f', v: '\v' };
const decode = text => text.replace(/\\(?:U([\da-f]{4})|([0-7]{1,3})|([\s\S]))/giu, (raw, hex, octal, char) =>
  hex && raw[1] === 'U' ? String.fromCharCode(parseInt(hex, 16)) : octal ? String.fromCharCode(parseInt(octal, 8)) : char ? controls[char] ?? char : raw.slice(1));

export const encodeString = value => '"' + value.replace(/[\\"]/g, '\\$&').replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t') + '"';

/** Some tools write a property list, as XML or compiled, under the same name. */
export const holdsPairs = text => !/^\uFEFF?\s*(?:<|bplist)/.test(text);

/** Returns nodes like { type, value, items, offset }. "lead" is where the comment above a text starts. */
export function parseStrings(text, fail) {
  let at = text.startsWith('\uFEFF') ? 1 : 0, lead;
  if (!holdsPairs(text)) fail(0, 'Expected "key" = "value"; found a property list');
  // The next word or sign.
  function read() {
    while (at < text.length) {
      const start = at;
      token.lastIndex = at;
      const match = token.exec(text);
      if (!match) fail(start, text.startsWith('/*', at) ? 'Unclosed comment' : /["']/.test(text[at]) ? 'Unclosed text' : 'Unexpected ' + JSON.stringify(String.fromCodePoint(text.codePointAt(at))));
      at = token.lastIndex;
      const [raw, double, single, word, sign] = match;
      if (sign) return { sign, start };
      const value = double ?? single ?? word;
      if (value !== undefined) return { value: word ?? decode(value), start, end: at };
      if (raw[0] === '/') lead ??= start;
      // A comment that is followed by an empty line does not belong to the next text.
      else if (/\n[ \t]*\r?\n/.test(raw)) lead = undefined;
    }
    return null;
  }

  const items = new Map(), duplicates = [];
  for (;;) {
    lead = undefined;
    const key = read();
    if (!key) break;
    if (key.sign === ';') continue;
    if (key.sign) fail(key.start, 'Expected a key');
    const above = lead;
    let value = key, next = read();
    if (next?.sign === '=') {
      value = read();
      if (!value || value.sign) fail(value?.start ?? key.start, 'Expected a text for ' + JSON.stringify(key.value));
      next = read();
    }
    if (next?.sign !== ';') fail(value.start, 'Expected ";" after ' + JSON.stringify(key.value));
    // "key"; alone uses the key as its text.
    const node = { type: 'string', value: value.value, offset: key.start, ...(above !== undefined && { lead: above }), ...(value !== key && { span: [value.start, value.end] }) };
    if (items.has(key.value)) duplicates.push({ key: key.value, first: items.get(key.value), again: node });
    items.set(key.value, node);
  }
  return { type: 'object', items, duplicates, offset: 0 };
}
