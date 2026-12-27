// Reads Java's "messages_tr.properties": key = value, with "\" at the end of a line that goes on.
const controls = { n: '\n', t: '\t', r: '\r', f: '\f' };
const decode = text => text.replace(/\\(?:\r?\n[ \t\f]*|u([\da-f]{4})|([\s\S]))/gi, (raw, hex, char) => hex ? String.fromCharCode(parseInt(hex, 16)) : char && !/^\\\r?\n/.test(raw) ? controls[char] ?? char : '');
const entry = /[ \t\f]*((?:\\(?:\r\n|[\s\S])|[^\\\s=:])+)(?:[ \t\f]*[=:][ \t\f]*|[ \t\f]+|(?=\r?\n|$))((?:\\(?:\r\n|[\s\S])|[^\\\r\n])*)/y;

/** Write a text in the style of its file: older files have "\u00fc" in place of "ü". */
export const encodeProperty = (value, plain = false) => value.replace(/\\/g, '\\\\').replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t').replace(/^ /, '\\ ')
  .replace(plain ? /[^\x20-\x7e]/g : /(?!)/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
export const encodeName = (key, plain) => encodeProperty(key, plain).replace(/^\\ /, ' ').replace(/[ =:]/g, '\\$&').replace(/^[#!]/, '\\$&');
export const isPlain = text => !/[^\x00-\x7f]/.test(text) && /\\u[\da-f]{4}/i.test(text);

/** Returns nodes like { type, value, items, offset }. "lead" is where the comment above a text starts. */
export function parseProperties(text, fail) {
  const items = new Map(), duplicates = [];
  let at = text.startsWith('\uFEFF') ? 1 : 0, lead;
  while (at < text.length) {
    const [blank] = /^[ \t\f]*(?:\r?\n|\r|$)/.exec(text.slice(at, at + 2000)) ?? [];
    if (blank !== undefined && (blank || at === text.length)) { lead = undefined; at += blank.length; continue; }
    if (/^[ \t\f]*[#!]/.test(text.slice(at, at + 500))) {
      lead ??= at;
      const end = text.indexOf('\n', at);
      at = end < 0 ? text.length : end + 1;
      continue;
    }
    entry.lastIndex = at;
    const match = entry.exec(text);
    if (!match) fail(at, 'Expected key = value');
    const start = at + /^[ \t\f]*/.exec(match[0])[0].length, end = entry.lastIndex, key = decode(match[1]);
    const node = { type: 'string', value: decode(match[2]), offset: start, ...(lead !== undefined && { lead }), span: [end - match[2].length, end] };
    if (items.has(key)) duplicates.push({ key, first: items.get(key), again: node });
    items.set(key, node);
    lead = undefined;
    at = end + /^(?:\r?\n|\r)?/.exec(text.slice(end, end + 2))[0].length;
  }
  return { type: 'object', items, duplicates, offset: 0 };
}

// java.text.MessageFormat prints what is between two apostrophes as it is, so "l'article {0}" shows "larticle {0}".
/** The variables that a single apostrophe switches off. */
export function quotedAway(text) {
  const lost = [];
  let quoted = false;
  for (const [part] of text.matchAll(/''|'|\{\d+[^{}]*\}|[\s\S]/g)) {
    if (part === "'") quoted = !quoted;
    else if (quoted && /^\{\d/.test(part)) lost.push(part);
  }
  return lost;
}
/** Does this file double its apostrophes, as MessageFormat asks for? Counts only texts with a variable. */
export function doubles(tree) {
  let twice = 0, once = 0;
  for (const { value } of tree.items.values()) if (/\{\d/.test(value ?? '')) { if (/(?<!')''(?!')/.test(value)) twice++; else if (/\p{L}'\p{L}/u.test(value)) once++; }
  return twice > once * 2;
}
