// Reads "<?php return [ … ];" language files as data. PHP code is never run.
const NO_ARRAY = 'Expected "return [ … ]"';
const space = /(?:\s+|\/\/(?:(?!\?>)[^\r\n])*|#(?!\[)(?:(?!\?>)[^\r\n])*|\/\*[\s\S]*?\*\/)+/y;
const word = /\\?[a-z_\x80-\uffff][\w\x80-\uffff\\]*(?:::[a-z_]\w*)?/iy;
const number = /[+-]?(?:0x[\da-f_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:e[+-]?\d+)?)/iy;
const heredoc = /<<<[ \t]*(?:"(\w+)"|'(\w+)'|(\w+))\r?\n/y;
const escapes = { n: '\n', t: '\t', r: '\r', v: '\v', e: '\x1b', f: '\f', '\\': '\\', $: '$', '"': '"' };

function unescape(text) {
  return text.replace(/\\(?:([ntrvef\\$"])|x([\da-f]{1,2})|u\{([\da-f]+)\}|([0-7]{1,3}))/gi, (raw, simple, hex, unicode, octal) => {
    if (simple) return escapes[simple] ?? raw;
    const code = octal ? parseInt(octal, 8) & 255 : parseInt(hex ?? unicode, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : raw;
  });
}

/** Returns nodes like { type, value, items, offset }. Calls fail(offset, message) on unsupported input. */
export function parsePhp(text, fail) {
  let at = 0;
  const take = regex => {
    regex.lastIndex = at;
    const match = regex.exec(text);
    if (match) at = regex.lastIndex;
    return match;
  };
  const skip = () => take(space);

  function quoted() {
    const start = at, quote = text[at++];
    while (at < text.length && text[at] !== quote) at += text[at] === '\\' ? 2 : 1;
    if (at >= text.length) fail(start, 'Unclosed string');
    const raw = text.slice(start + 1, at++);
    return quote === "'" ? raw.replace(/\\([\\'])/g, '$1') : unescape(raw);
  }

  function block() {
    const start = at, opening = take(heredoc);
    if (!opening) return undefined;
    const closing = new RegExp('^([ \\t]*)' + (opening[1] ?? opening[2] ?? opening[3]) + '\\b', 'gm');
    closing.lastIndex = at;
    const end = closing.exec(text);
    if (!end) fail(start, 'Unclosed heredoc');
    const body = text.slice(at, end.index).replace(/\r?\n$/, '').split('\n').map(row => row.slice(end[1].length)).join('\n');
    at = closing.lastIndex;
    return opening[2] ? body : unescape(body.replace(/\\"/g, '\\\\"'));
  }

  // Step over an expression that has no fixed value, such as "env('NAME')".
  function expression() {
    for (let depth = 0; at < text.length;) {
      if (skip()) continue;
      const char = text[at];
      if (char === "'" || char === '"') quoted();
      else if (char === '<' && block() !== undefined) continue;
      else if (!depth && (/[,;\])}]/.test(char) || text.startsWith('=>', at))) return;
      else {
        if (/[[({]/.test(char)) depth++;
        if (/[\])}]/.test(char)) depth--;
        at++;
      }
    }
  }

  function single() {
    const offset = at, char = text[at];
    if (char === '[') { at++; return list(offset, ']'); }
    if (char === "'" || char === '"') return { type: 'string', value: quoted(), offset };
    const body = char === '<' ? block() : undefined;
    if (body !== undefined) return { type: 'string', value: body, offset };
    const digits = take(number);
    if (digits) return { type: 'number', value: Number(digits[0].replaceAll('_', '')), offset };
    const name = take(word)?.[0].toLowerCase();
    if (name === 'array') {
      skip();
      if (text[at] === '(') { at++; return list(offset, ')'); }
    }
    if (name === 'true' || name === 'false') return { type: 'boolean', value: name === 'true', offset };
    if (name === 'null') return { type: 'null', value: null, offset };
    if (name === 'php_eol') return { type: 'string', value: '\n', offset };
    return null;
  }

  function value() {
    skip();
    const offset = at;
    let node = single(), end = at;
    for (;;) {
      skip();
      if (!node || at >= text.length || /[,;\])]/.test(text[at]) || text.startsWith('=>', at)) break;
      if (node.type === 'string' && /['"]/.test(text[at])) fail(at, 'Expected ","');
      const joined = text[at] === '.' && ['string', 'number'].includes(node.type);
      if (joined) { at++; skip(); }
      const next = joined ? single() : null;
      node = next && ['string', 'number'].includes(next.type)
        ? { type: 'string', value: String(node.value) + next.value, offset } : null;
      end = at;
    }
    if (node) return node.type === 'string' ? { ...node, span: [offset, end] } : node;
    at = offset;
    expression();
    if (at === offset) fail(offset, 'Expected a PHP value');
    return { type: 'expression', value: text.slice(offset, at).trim(), offset };
  }

  function list(offset, end) {
    const inside = at;
    const items = new Map(), duplicates = [];
    let index = 0;
    for (;;) {
      skip();
      if (at >= text.length) fail(offset, 'Unclosed array');
      if (text[at] === end) { at++; return { type: 'object', items, offset, inside, duplicates }; }
      const start = at;
      let key, node = value();
      if (text.startsWith('=>', at)) {
        at += 2;
        key = node.type === 'object' ? fail(start, 'Invalid array key') : node.value ?? '';
        if (typeof key === 'string' && /^(?:0|-?[1-9]\d{0,14})$/.test(key)) key = Number(key);
        if (typeof key === 'boolean') key = Number(key);
        node = value();
      } else key = index;
      if (typeof key === 'number') index = Math.max(index, Math.trunc(key) + 1);
      // PHP keeps the last of two equal keys.
      node = { ...node, offset: start };
      if (items.has(key)) duplicates.push({ key, first: items.get(key), again: node });
      items.set(key, node);
      skip();
      if (text[at] === ',') at++;
      else if (text[at] !== end) fail(at < text.length ? at : offset, 'Expected "," or "' + end + '"');
    }
  }

  const open = /^\uFEFF?\s*<\?php\b/.exec(text);
  if (!open) fail(0, 'Expected <?php');
  at = open[0].length;
  for (;;) {
    skip();
    if (at >= text.length) fail(0, NO_ARRAY);
    const start = at;
    if (take(/return\b/iy)) {
      const node = value();
      if (node.type !== 'object') fail(start, NO_ARRAY);
      return node;
    }
    // declare(), namespace, use and guards such as "defined('X') || exit;".
    if (!take(/(?:declare|namespace|use|defined)\b/iy)) fail(start, NO_ARRAY);
    expression();
    while (text[at] === ',') { at++; expression(); }
    if (text[at] !== ';') fail(start, 'Expected ";"');
    at++;
  }
}

/** Is this a data file? A syntax error inside the array still counts, so it gets reported. */
export function holdsArray(text) {
  try { parsePhp(text, (at, message) => { throw new Error(message); }); } catch (error) { return error.message !== NO_ARRAY; }
  return true;
}
