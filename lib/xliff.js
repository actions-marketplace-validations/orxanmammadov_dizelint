import { decodeXml } from './xml.js';
// Reads XLIFF 1.2 and 2.0, as Angular, Symfony and Xcode write them. Each file has the original texts and the translations of one language.
const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<(\/?)([\w.:-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
const attributes = text => Object.fromEntries([...text.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, a, b]) => [name, decodeXml(a ?? b)]));
const NOT_XLIFF = 'Expected <xliff> with <file>';

// Elements inside a text become variables and tags: <x id="INTERPOLATION"/> is {INTERPOLATION}, and <g id="1"> is <1>.
function inline(name, { id = '' }, closing, empty) {
  if (name === 'mrk' || name === 'sub' || name === 'sm' || name === 'em' || name === 'cp') return '';
  const [, kind, what] = /^(START|CLOSE)_(\w+)$/.exec(id) ?? [];
  if (kind && empty) return '<' + (kind === 'CLOSE' ? '/' : '') + what.toLowerCase() + '>';
  if (id === 'LINE_BREAK') return '<br>';
  if (name === 'g' || name === 'pc') return '<' + (closing ? '/' : '') + (/^\w/.test(id) ? id : 'g') + (empty ? '/' : '') + '>';
  return empty || !closing ? '{' + id + '}' : '';
}

let latest;
function read(text, fail) {
  if (latest?.text === text) return latest;
  const units = [], stack = [];
  let file, unit, part, skipped = 0, seen = false, source, target, files = 0;
  token.lastIndex = 0;
  for (let at = text.startsWith('\uFEFF') ? 1 : 0; at < text.length;) {
    token.lastIndex = at;
    const match = token.exec(text);
    if (match?.index !== at) fail(at, 'Invalid XML');
    at = token.lastIndex;
    const [raw, cdata, slash, name, own, empty, words] = match;
    const plain = cdata ?? (words === undefined ? undefined : decodeXml(words));
    if (plain !== undefined) { if (part) part.value += plain; continue; }
    if (!name) continue;
    if (slash) {
      const open = stack.pop();
      if (open?.name !== name) fail(open?.at ?? match.index, open ? 'Unclosed <' + open.name + '>' : 'Unexpected </' + name + '>');
      if (part && open === part.open) { part.span = [open.end, match.index]; part.end = at; part = undefined; }
      else if (part) { const sign = inline(name, open.has, true, false); part.value += sign; if (sign) part.signs.push([sign, raw]); }
      if (open.skips) skipped--;
      continue;
    }
    const open = { name, at: match.index, end: at, has: attributes(own) };
    if (part) {
      const sign = inline(name, open.has, false, !!empty);
      part.value += sign;
      if (sign && !part.signs.some(([known]) => known === sign)) part.signs.push([sign, raw]);
      // What is inside <ph> or <it> describes the variable and is not shown.
      if (!empty) { if (['ph', 'it', 'bpt', 'ept', 'x', 'bx', 'ex'].includes(name)) { const close = text.indexOf('</' + name, at); if (close < 0) fail(match.index, 'Unclosed <' + name + '>'); part.signs.at(-1)[1] = text.slice(match.index, text.indexOf('>', close) + 1); at = text.indexOf('>', close) + 1; } else stack.push(open); }
      continue;
    }
    if (!empty) stack.push(open);
    if (stack.length > 100) fail(match.index, 'Maximum depth is 100');
    // Proposals from a translation memory look like translations.
    if (name === 'alt-trans' || name === 'matches' || name === 'glossary') { if (!empty) { open.skips = true; skipped++; } continue; }
    if (skipped) continue;
    if (name === 'xliff') { seen = true; source = open.has.srcLang; target = open.has.trgLang; }
    else if (!seen) fail(match.index, NOT_XLIFF);
    if (name === 'file') { file = open.has.original ?? open.has.id ?? ''; files++; source ??= open.has['source-language']; target ??= open.has['target-language']; }
    if (name === 'trans-unit' || name === 'unit') { unit = { at: match.index, id: open.has.resname ?? (name === 'unit' ? open.has.name : undefined) ?? open.has.id, file, fixed: open.has.translate === 'no', parts: 0 }; if (unit.id === undefined) fail(match.index, 'Expected an id'); }
    if (name === 'segment' && unit) unit.state = open.has.state;
    if ((name === 'source' || name === 'target') && unit) {
      const field = { open, value: '', signs: [], span: empty ? undefined : [at, at], end: at, state: open.has.state ?? unit.state };
      if (name === 'source') units.push(unit.last = { ...unit, number: ++unit.parts, source: field });
      else if (unit.last) unit.last.target = field;
      if (!empty) part = field;
    }
  }
  if (stack.length) fail(stack.at(-1).at, 'Unclosed <' + stack.at(-1).name + '>');
  if (!files) fail(0, NOT_XLIFF);
  // Several files of an iPhone app can have the same id.
  const count = new Map();
  for (const { id, file } of units) count.set(id, (count.get(id) ?? new Set()).add(file));
  const entries = units.filter(own => !own.fixed).map(own => ({ ...own, key: (count.get(own.id).size > 1 ? own.file.split('/').at(-1) + '/' : '') + own.id + (own.number > 1 ? ' #' + own.number : '') }));
  return latest = { text, entries, source, target };
}

const waits = ({ source, target }) => !target || !target.value || (/^(?:new|needs-translation|initial)$/.test(target.state ?? '') && target.value === source.value);

/** Nodes like { type, value, items, offset }. "side" picks the original texts, the translations, or "own", the translations where they exist and the original texts elsewhere. */
export function parseXliff(text, fail, side) {
  const items = new Map(), duplicates = [];
  for (const own of read(text, fail).entries) {
    const done = !waits(own), field = side === 'source' || (side === 'own' && !done) ? own.source : done ? own.target : null;
    if (!field) continue;
    const node = { type: 'string', value: field.value, offset: field.open.at, span: field.span };
    if (items.has(own.key)) duplicates.push({ key: own.key, first: items.get(own.key), again: node });
    items.set(own.key, node);
  }
  return { type: 'object', items, duplicates, offset: 0 };
}

/** What the file says about itself, see describePo(). */
export function describeXliff(text) {
  const { entries, source, target } = read(text, (_, detail) => { throw new Error(detail); });
  const names = entries.filter(({ source }) => /^[\w-]+(?:[.:/][\w-]+)+$|^[a-z]+(?:[_-][a-z\d]+)+$/i.test(source.value)).length;
  return { language: target, source, texts: entries.length, translated: entries.filter(own => own.target).length, keys: entries.length > 0 && names >= entries.length * 0.6 };
}

/** Change or add a translation, or remove a text with its unit. Returns undefined if that is not possible. */
export function writeXliff(text, path, value) {
  const own = read(text, (_, detail) => { throw new Error(detail); }).entries.filter(entry => entry.key === path[0]);
  if (own.length !== 1 || path.length !== 1) return undefined;
  const [{ source, target, at }] = own;
  if (value === undefined) {
    const close = /<\/(?:trans-unit|unit)\s*>[ \t]*(?:\r?\n)?/g;
    close.lastIndex = source.end;
    const start = text.lastIndexOf('\n', at) + 1;
    return close.exec(text) && !text.slice(start, at).trim() ? text.slice(0, start) + text.slice(close.lastIndex) : undefined;
  }
  let raw = '';
  const signs = [...target?.signs ?? [], ...source.signs].sort((a, b) => b[0].length - a[0].length);
  for (let i = 0; i < value.length;) {
    const sign = signs.find(([sign]) => value.startsWith(sign, i));
    raw += sign ? sign[1] : value[i].replace(/[&<>]/, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
    i += sign ? sign[0].length : 1;
  }
  if (target) {
    const open = text.slice(target.open.at, target.open.end).replace(/\s*\/>$/, '>').replace(/(\sstate=)(["'])(?:new|needs-translation)\2/, '$1$2translated$2');
    return text.slice(0, target.open.at) + open + raw + (target.span ? text.slice(target.span[1], target.end) : '</target>') + text.slice(target.end);
  }
  const line = text.lastIndexOf('\n', source.open.at - 1) + 1, margin = text.slice(line, source.open.at);
  return text.slice(0, source.end) + (margin.trim() ? '' : (text.includes('\r\n') ? '\r\n' : '\n') + margin) + '<target>' + raw + '</target>' + text.slice(source.end);
}

/** The ids of the texts, and the original texts if they are only names such as "cart.title". */
export function xliffKeys(text) {
  const { keys } = describeXliff(text);
  return [...new Set(read(text, () => {}).entries.flatMap(({ id, source }) => keys ? [id, source.value] : [id]))].filter(Boolean);
}

/** Give a text another id, and another original text if that is the same name. See renamePo(). */
export function renameXliff(text, old, now) {
  const { entries } = read(text, (_, detail) => { throw new Error(detail); }), { keys } = describeXliff(text), edits = new Map();
  const own = entries.filter(({ id, source }) => id === old || (keys && source.value === old));
  if (!own.length) return null;
  if (own.length > 1 || entries.some(({ id, source }) => id === now || source.value === now)) return undefined;
  const [{ at, source }] = own, tag = /^<(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(text.slice(at))[0];
  for (const match of tag.matchAll(/\s(id|resname|name)\s*=\s*(["'])(.*?)\2/g)) if (decodeXml(match[3]) === old) { const start = at + match.index + match[0].length - 1 - match[3].length; edits.set(start, start + match[3].length); }
  if (source.value === old && source.span) edits.set(...source.span);
  for (const [start, end] of [...edits].sort((a, b) => b[0] - a[0])) text = text.slice(0, start) + now + text.slice(end);
  return edits.size ? text : undefined;
}
