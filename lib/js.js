// Reads language files such as "export default { … }" as data. The code is never run.
const NO_OBJECT = 'Expected an exported object';
const space = /(?:\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/)+/y;
const word = /[\p{ID_Start}$_][\p{ID_Continue}$]*/yu;
const number = /-?(?:0x[\da-f_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:e[+-]?\d+)?)(?![\w$])/iy;
const regex = /\/(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^/\\[\r\n])+\/[a-z]*/iy;
// A line that starts like this begins a new statement, even without a semicolon before it.
const statement = /(?:export|import|const|let|var|function|class|type|interface|enum|declare|async|module|exports|if|for|return)\b|@/y;
const escapes = { n: '\n', t: '\t', r: '\r', v: '\v', b: '\b', f: '\f', 0: '\0' };
const MAX_NODES = 1_000_000;

const unescape = text => text.replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|(\r\n|[\s\S]))/gi, (raw, long, unicode, hex, char) => {
  if (char !== undefined) return /[\r\n\u2028\u2029]/.test(char) ? '' : escapes[char] ?? char;
  const code = parseInt(long ?? unicode ?? hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : raw;
});

/** Returns nodes like { type, value, items, offset }. Calls fail(offset, message) on unsupported input. */
export function parseJs(text, fail) {
  let at = 0;
  const known = new Map();
  const take = pattern => {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (match) at = pattern.lastIndex;
    return match;
  };
  const skip = () => take(space)?.[0];
  const next = pattern => { pattern.lastIndex = at; return pattern.test(text); };

  // Returns undefined for a template with "${…}", whose text is not fixed.
  function quoted() {
    const start = at, quote = text[at++];
    let fixed = true;
    while (at < text.length && text[at] !== quote) {
      if (quote !== '`' && /[\r\n]/.test(text[at])) break;
      if (quote === '`' && text.startsWith('${', at)) {
        fixed = false;
        at += 2;
        expression();
        if (text[at] !== '}') fail(start, 'Unclosed template');
        at++;
      } else at += text[at] === '\\' ? (text.startsWith('\r\n', at + 1) ? 3 : 2) : 1;
    }
    if (text[at] !== quote || at >= text.length) fail(start, 'Unclosed string');
    at++;
    const raw = text.slice(start + 1, at - 1);
    return fixed ? unescape(quote === '`' ? raw.replace(/\r\n?/g, '\n') : raw) : undefined;
  }

  // Step over code without a fixed value. In statements, a new line may end it.
  function expression(lines = false) {
    let previous = '';
    for (let depth = 0; at < text.length;) {
      const gap = skip();
      if (gap) {
        if (lines && !depth && /[\r\n]/.test(gap) && next(statement)) return;
        continue;
      }
      const char = text[at];
      // The comma in "Map<string, number>" separates types, not values.
      if (char === '<' && !gap && previous === 'a' && !/\s/.test(text[at - 1]) && typeArguments()) continue;
      if (/['"`]/.test(char)) quoted();
      else if (!depth && /[,;\])}]/.test(char)) return;
      // After a value, "/" divides. Elsewhere it starts a regular expression.
      else if (char === '/' && !/[\p{ID_Continue}$)\]}'"`]/u.test(previous) && take(regex)) { /* stepped over */ }
      else if (next(word)) {
        previous = /^(?:return|typeof|case|in|of)$/.test(take(word)[0]) ? '' : 'a';
        continue;
      } else {
        if (/[[({]/.test(char)) depth++;
        if (/[\])}]/.test(char)) depth--;
        at++;
        // "function f() { … } const a = …"
        if (lines && !depth && char === '}' && next(statement)) return;
      }
      previous = char;
    }
  }

  function typeArguments() {
    const start = at;
    at++;
    skipType('>');
    while (text[at] === ',') { at++; skipType('>'); }
    if (text[at] === '>') return !!++at;
    at = start;
    return false;
  }

  // "Record<string, { a: string }>" up to the end of the type.
  function skipType(end) {
    for (let depth = 0; at < text.length;) {
      const gap = skip();
      if (gap) {
        if (!end && !depth && /[\r\n]/.test(gap)) return;
        continue;
      }
      const char = text[at];
      if (text.startsWith('=>', at)) { at += 2; continue; }
      if (!depth && (char === end || /[,;)\]}=]/.test(char))) return;
      if (/['"`]/.test(char)) { quoted(); continue; }
      if (/[[({<]/.test(char)) depth++;
      if (/[\])}>]/.test(char)) depth--;
      at++;
    }
  }

  function lookup(path) {
    const [name, ...rest] = path;
    let node = known.get(name);
    for (const key of rest) node = node?.type === 'object' ? node.items.get(key) : undefined;
    return node;
  }

  function single() {
    const offset = at, char = text[at];
    if (char === '{') { at++; return object(offset); }
    if (char === '[') { at++; return array(offset); }
    if (char && /['"`]/.test(char)) {
      const value = quoted();
      return value === undefined ? null : { type: 'string', value, offset };
    }
    if (char === '(') {
      // Either "({ … })" or the parameters of a function.
      at++;
      const inner = attempt(() => value());
      skip();
      return inner && inner.type !== 'expression' && text[at] === ')' ? (at++, inner) : null;
    }
    const digits = take(number);
    if (digits) return { type: 'number', value: Number(digits[0].replaceAll('_', '')), offset };
    const first = take(word)?.[0];
    if (!first) return null;
    if (first === 'true' || first === 'false') return { type: 'boolean', value: first === 'true', offset };
    if (first === 'null') return { type: 'null', value: null, offset };
    const path = [first];
    while (text[at] === '.' && ++at) path.push(take(word)?.[0]);
    // "defineMessages({ … })" and "Object.freeze({ … })" return their argument.
    if (path.join('.') === 'Object.freeze' || (path.length === 1 && /^define[A-Z]/.test(first))) {
      if (text[at] === '<') typeArguments();
      if (text[at] !== '(') return null;
      at++;
      const inner = attempt(() => value());
      skip();
      if (text[at] === ',') { at++; skip(); }
      return inner && inner.type !== 'expression' && text[at] === ')' ? (at++, inner) : null;
    }
    const found = lookup(path);
    return found && found.type !== 'expression' ? { ...found, offset } : null;
  }

  // Parameters such as "({ a = 1 })" are not data. Go back and step over them.
  function attempt(read) {
    const outer = fail;
    const stop = {};
    fail = () => { throw stop; };
    try { return read(); } catch (error) { if (error !== stop) throw error; return null; } finally { fail = outer; }
  }

  function value(top = false) {
    skip();
    const offset = at;
    let node = single(), end = at;
    while (node) {
      const gap = skip();
      if (at >= text.length || /[,;)\]}]/.test(text[at])) break;
      if (take(/(?:as|satisfies)\b/y)) { skipType(); continue; }
      if (text[at] === '!' && text[at + 1] !== '=') { at++; continue; }
      if (top && /[\r\n]/.test(gap ?? '') && next(/[\p{ID_Start}$_@'"]/yu)) break;
      if (next(/['"]|(?!in\b|instanceof\b)[\p{ID_Start}$_]/yu)) fail(at, 'Expected ","');
      const joined = text[at] === '+' && text[at + 1] !== '+' && ['string', 'number'].includes(node.type);
      if (joined) { at++; skip(); }
      const other = joined ? single() : null;
      node = other && ['string', 'number'].includes(other.type) && (node.type === 'string' || other.type === 'string')
        ? { type: 'string', value: String(node.value) + other.value, offset } : null;
      end = at;
    }
    if (node) return node.type === 'string' && !node.span ? { ...node, span: [offset, end] } : node;
    at = offset;
    expression(top);
    if (at === offset) fail(offset, 'Expected a value');
    return { type: 'expression', value: text.slice(offset, at).trim(), offset };
  }

  function separator(offset, end) {
    skip();
    if (text[at] === ',') at++;
    else if (text[at] !== end) fail(at < text.length ? at : offset, 'Expected "," or "' + end + '"');
  }

  function array(offset) {
    const items = new Map();
    let open = false;
    for (;;) {
      skip();
      if (at >= text.length) fail(offset, 'Unclosed array');
      if (text[at] === ']') { at++; return { type: 'array', items, offset, ...(open && { open }) }; }
      const start = at;
      if (text.startsWith('...', at)) {
        at += 3;
        const more = value();
        if (more.type === 'array' && !more.open) for (const child of more.items.values()) items.set(items.size, child);
        else open = true;
      } else items.set(items.size, { ...value(), offset: start });
      separator(offset, ']');
    }
  }

  function keyName() {
    if (/['"]/.test(text[at])) return quoted();
    if (text[at] === '[') {
      const start = ++at, node = value();
      if (text[at] !== ']') fail(start, 'Expected "]"');
      at++;
      return node.type === 'string' || node.type === 'number' ? String(node.value) : '[' + node.value + ']';
    }
    const digits = take(number);
    return digits ? String(Number(digits[0].replaceAll('_', ''))) : take(word)?.[0];
  }

  function object(offset) {
    const inside = at;
    const items = new Map(), own = new Map(), duplicates = [];
    let open = false;
    for (;;) {
      skip();
      if (at >= text.length) fail(offset, 'Unclosed object');
      if (text[at] === '}') { at++; return { type: 'object', items, offset, inside, duplicates, ...(open && { open }) }; }
      const start = at;
      if (text.startsWith('...', at)) {
        at += 3;
        const more = value();
        if (more.type === 'object') for (const [k, child] of more.items) items.set(k, child);
        // The keys come from another file.
        if (more.type !== 'object' || more.open) open = true;
        separator(offset, '}');
        continue;
      }
      if (text[at] === '*') { at++; skip(); }
      let key = keyName();
      skip();
      if (/^(?:async|get|set)$/.test(key) && !/[:,(}<]/.test(text[at] ?? '')) {
        if (text[at] === '*') { at++; skip(); }
        key = keyName();
        skip();
      }
      if (key === undefined) fail(start, 'Expected a key');
      let node;
      if (text[at] === ':') { at++; node = value(); }
      else if (/[(<]/.test(text[at] ?? '')) {
        expression();
        node = { type: 'expression', value: key };
      } else node = lookup([key]) ?? { type: 'expression', value: key };
      node = { ...node, offset: start };
      if (own.has(key)) duplicates.push({ key, first: own.get(key), again: node });
      own.set(key, node);
      items.set(key, node);
      separator(offset, '}');
    }
  }

  const named = new Map();
  let root;
  const aliases = [];
  for (let last = -1; at < text.length;) {
    skip();
    // Always move on, whatever the file holds.
    if (at === last) { at++; skip(); }
    last = at;
    const isExport = !!take(/export\b/y);
    skip();
    if (isExport && take(/default\b|=(?!=)/y)) root = value(true);
    else if (take(/(?:module\s*\.\s*exports|exports\s*\.\s*default)\s*=(?!=)/y)) root = value(true);
    else if (take(/(?:const|let|var)\b/y)) {
      do {
        skip();
        const name = take(word)?.[0];
        skip();
        if (name && text[at] === ':') { at++; skipType('='); }
        if (!name || text[at] !== '=') { expression(true); break; }
        at++;
        const node = value(true);
        known.set(name, node);
        if (isExport) named.set(name, node);
        skip();
      } while (text[at] === ',' && ++at);
    } else if (isExport && text[at] === '{') {
      const end = text.indexOf('}', at);
      const list = text.slice(at + 1, end < 0 ? at + 1 : end);
      at += list.length + 2;
      skip();
      if (!take(/from\b/y)) aliases.push(...list.split(',').map(part => part.trim().split(/\s+as\s+/)));
    } else {
      const property = take(/exports\s*\.\s*([\p{ID_Start}$_][\p{ID_Continue}$]*)\s*=(?!=)/yu)?.[1];
      if (property) named.set(property, value(true));
      else expression(true);
    }
  }
  for (const [name, alias = name] of aliases) {
    if (!known.has(name)) continue;
    if (alias === 'default') root ??= known.get(name);
    else named.set(alias, known.get(name));
  }
  if (root?.type !== 'object') {
    if (root) fail(0, NO_OBJECT);
    const objects = [...named.values()].filter(node => node.type === 'object');
    // "export const tr = { … }" names the language, so its content is the catalog.
    root = objects.length === 1 ? objects[0] : objects.length ? { type: 'object', items: named, offset: 0 } : fail(0, NO_OBJECT);
  }
  // Constants can repeat each other into billions of nodes.
  const sizes = new Map();
  const size = node => {
    if (!node.items) return 1;
    if (!sizes.has(node.items)) sizes.set(node.items, [...node.items.values()].reduce((sum, child) => sum + size(child), 1));
    return sizes.get(node.items);
  };
  if (size(root) > MAX_NODES) fail(0, 'Too many values');
  return root;
}

/** Is this a data file? A syntax error inside the object still counts, so it gets reported. */
export function holdsObject(text) {
  try { parseJs(text, (at, message) => { throw new Error(message); }); } catch (error) { return error.message !== NO_OBJECT; }
  return true;
}
