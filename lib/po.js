// Reads gettext's .po files. Each has the original texts and the translations of one language.
const controls = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v' };
const decode = text => text.replace(/\\(?:x([\da-f]{2})|([0-7]{1,3})|([\s\S]))/gi, (raw, hex, octal, char) => hex ? String.fromCharCode(parseInt(hex, 16)) : octal ? String.fromCharCode(parseInt(octal, 8)) : controls[char] ?? char);
const line = /[ \t]*(?:(#~)?[ \t]*(msgctxt|msgid_plural|msgid|msgstr(?:\[(\d+)\])?)?[ \t]*"((?:[^"\\\r\n]|\\.)*)"[ \t]*|(#[^\r\n]*)?)(?:\r?\n|\r|$)/y;

const escaped = value => value.replace(/[\\"]/g, '\\$&').replaceAll('\t', '\\t').replaceAll('\r', '\\r').replaceAll('\n', '\\n');
/** Texts with several lines start with an empty one, as gettext writes them. */
export const encodePo = (value, eol = '\n', margin = '') => /\n(?=[\s\S])/.test(value)
  ? ['', ...value.split(/(?<=\n)/)].map(part => '"' + escaped(part) + '"').join(eol + margin) : '"' + escaped(value) + '"';

// A file is read once for its original texts and once for its translations.
let latest;
function read(text, fail) {
  if (latest?.text === text) return latest;
  const entries = [];
  let at = text.startsWith('\uFEFF') ? 1 : 0, entry, field, lead;
  while (at < text.length) {
    line.lastIndex = at;
    const match = line.exec(text), start = at;
    if (!match) fail(at, 'Expected msgid "…", msgstr "…" or a comment');
    at = line.lastIndex;
    const [, old, keyword, index, value, comment] = match;
    if (comment !== undefined || value === undefined) {
      // An empty line ends a block of comments, unless a text follows.
      if (comment === undefined) lead = undefined;
      else if (!comment.startsWith('#~')) { lead ??= { at: start, flags: [] }; if (comment.startsWith('#,')) lead.flags.push(...comment.slice(2).split(',').map(flag => flag.trim())); }
      continue;
    }
    if (old) { entry = field = lead = undefined; continue; }
    const quote = text.indexOf('"', start + match[0].indexOf(keyword ?? '"')), end = text.lastIndexOf('"', at - 1) + 1;
    if (keyword) {
      if (keyword === 'msgctxt' || (keyword === 'msgid' && !(entry && entry.id === undefined))) {
        entry = { at: start, offset: start, lead, flags: lead?.flags ?? [], forms: new Map() };
        entries.push(entry);
        lead = undefined;
      }
      if (!entry) fail(start, 'Expected msgid');
      field = { text: decode(value), span: [quote, end], offset: start };
      if (keyword === 'msgctxt') entry.context = field;
      else if (keyword === 'msgid') { entry.id = field; entry.offset = start; }
      else if (keyword === 'msgid_plural') entry.plural = field;
      else entry.forms.set(Number(index ?? 0), field);
    } else {
      if (!field) { if (entry === undefined) continue; fail(start, 'Expected a keyword'); }
      field.text += decode(value);
      field.span[1] = end;
    }
    entry.end = at;
  }
  for (const own of entries) if (!own.id || !own.forms.size) fail(own.offset, own.id ? 'Expected msgstr' : 'Expected msgid');
  const head = entries.find(own => own.id.text === '' && !own.context)?.forms.get(0)?.text ?? '';
  const header = name => new RegExp('^' + name + ':[ \\t]*(.*?)[ \\t]*$', 'mi').exec(head)?.[1];
  return latest = { text, entries: entries.filter(own => own.id.text !== '' || own.context), language: header('Language'), rule: pluralRule(header('Plural-Forms')) };
}

/** Read "nplurals=2; plural=(n != 1);" as { count, of(n) }. Null if it is not filled in. */
export function pluralRule(value) {
  const [, count, source] = /nplurals\s*=\s*(\d+)\s*;\s*plural\s*=\s*([^;]+)/.exec(value ?? '') ?? [];
  if (!count) return null;
  const signs = source.match(/\d+|n|[=!<>]=|&&|\|\||[-+*/%<>!?:()]|\S/g);
  let at = 0;
  const levels = [['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']];
  const calculate = { '||': (a, b) => +(a || b), '&&': (a, b) => +(a && b), '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b), '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b), '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => Math.trunc(a / b), '%': (a, b) => a % b };
  function choice(depth) {
    if (depth > 100) throw new Error();
    const test = binary(0, depth + 1);
    if (signs[at] !== '?') return test;
    at++;
    const yes = choice(depth + 1);
    if (signs[at++] !== ':') throw new Error();
    const no = choice(depth + 1);
    return n => test(n) ? yes(n) : no(n);
  }
  function binary(level, depth) {
    if (level === levels.length) return single(depth);
    let left = binary(level + 1, depth);
    while (levels[level].includes(signs[at])) { const own = calculate[signs[at++]], first = left, second = binary(level + 1, depth); left = n => own(first(n), second(n)); }
    return left;
  }
  function single(depth) {
    const sign = signs[at++];
    if (sign === '!') { const own = single(depth + 1); return n => +!own(n); }
    if (sign === '(') { const own = choice(depth + 1); if (signs[at++] !== ')') throw new Error(); return own; }
    if (sign === 'n') return n => n;
    if (/^\d+$/.test(sign)) return () => Number(sign);
    throw new Error();
  }
  try {
    const of = choice(0);
    return at === signs.length && Number.isInteger(of(1)) ? { count: Number(count), of } : null;
  } catch { return null; }
}

/** The key of an entry. The context tells two equal texts apart. */
const keyOf = ({ context, id }) => context ? id.text + ' (' + context.text + ')' : id.text;

/**
 * Nodes like { type, value, items, offset }. "side" picks the original texts, the translations,
 * or "own", which are the translations where they exist and the original texts elsewhere.
 */
export function parsePo(text, fail, side) {
  const { entries, rule } = read(text, fail), items = new Map(), duplicates = [], pending = new Set();
  const form = ({ text, span, offset }) => ({ type: 'string', value: text, offset, span });
  for (const entry of entries) {
    const { id, plural, forms, flags, offset, lead } = entry, place = { offset, ...(lead && { lead: lead.at }), close: entry.end };
    // gettext leaves out texts that nobody has confirmed yet.
    const done = !flags.includes('fuzzy') && [...forms.values()].some(({ text }) => text);
    let node;
    if (side === 'source' || (side === 'own' && !done)) {
      node = plural ? { type: 'object', plural: true, items: new Map([['one', form(id)], ['other', form(plural)]]) } : form(id);
    } else if (done && side === 'own' && plural) {
      // Texts of the source language, for a file whose originals are only names.
      const shown = [...forms].filter(([, { text }]) => text), one = shown.find(([index]) => index === (rule?.of(1) ?? 0)) ?? shown[0];
      node = { type: 'object', plural: true, items: new Map([['one', form(one[1])], ['other', form(shown.at(-1)[1])]]) };
    } else if (done) {
      const all = Math.max(rule?.count ?? 0, ...[...forms.keys()].map(index => index + 1));
      node = !plural ? form(forms.get(0) ?? [...forms.values()][0]) : { type: 'object', plural: true, items: new Map([...forms].filter(([, { text }]) => text).map(([index, own]) => ['msgstr[' + index + ']', { ...form(own), ...uses(rule, index) }])),
        absent: Array.from({ length: all }, (_, index) => index).filter(index => !forms.get(index)?.text).map(index => 'msgstr[' + index + ']') };
    }
    const key = keyOf(entry);
    if (!node) { if (flags.includes('fuzzy')) pending.add(key); continue; }
    if (items.has(key)) duplicates.push({ key, first: items.get(key), again: { ...node, ...place } });
    items.set(key, { ...node, ...place });
  }
  return { type: 'object', items, duplicates, pending, offset: 0 };
}

// "often" tells a form for one, twenty-one and so on from a form for a few numbers only.
function uses(rule, index) {
  if (!rule) return { often: index > 0, one: index === 0 };
  if (!rule.counts) {
    rule.counts = new Map();
    for (let n = 0; n <= 1000; n++) { const form = rule.of(n); rule.counts.set(form, (rule.counts.get(form) ?? 0) + 1); }
  }
  return { often: (rule.counts.get(index) ?? 0) > 5, one: rule.of(1) === index };
}

/** What the file says about itself: { language, keys }. "keys" is true if the originals are names such as "cart.title". */
export function describePo(text) {
  const { entries, language } = read(text, (_, detail) => { throw new Error(detail); }), names = entries.filter(({ id }) => /^[\w-]+(?:[.:/][\w-]+)+$|^[a-z]+(?:[_-][a-z\d]+)+$/i.test(id.text)).length;
  return { language: language || undefined, texts: entries.length, keys: entries.length > 0 && names >= entries.length * 0.6 };
}

/** Change, add or, without a value, remove a text. The path is a key, followed by "msgstr[1]". Returns undefined if that is not possible. */
export function writePo(text, path, value) {
  const { entries } = read(text, (_, detail) => { throw new Error(detail); }), eol = text.includes('\r\n') ? '\r\n' : '\n';
  const own = entries.filter(entry => keyOf(entry) === path[0]);
  if (own.length !== 1) return undefined;
  const [entry] = own, start = entry.lead?.at ?? entry.at;
  if (value === undefined) {
    if (path.length > 1) return undefined;
    const gap = /^(?:[ \t]*\r?\n)?/.exec(text.slice(entry.end))[0].length;
    return text.slice(0, start) + text.slice(entry.end + gap);
  }
  const index = Number(/^msgstr\[(\d+)\]$/.exec(path[1] ?? 'msgstr[0]')?.[1] ?? NaN), field = entry.forms.get(index);
  if (path.length !== (entry.plural ? 2 : 1) || Number.isNaN(index)) return undefined;
  let body;
  if (field) body = text.slice(start, field.span[0]) + encodePo(value, eol) + text.slice(field.span[1], entry.end);
  else {
    const last = entry.forms.get(index - 1);
    if (!last) return undefined;
    body = text.slice(start, last.span[1]) + eol + 'msgstr[' + index + '] ' + encodePo(value, eol) + text.slice(last.span[1], entry.end);
  }
  // Someone looked at this text now, so gettext may use it.
  if (entry.flags.includes('fuzzy')) {
    const cut = entry.offset - start;
    body = body.slice(0, cut).split(/(?<=\n)/).flatMap(line => {
      if (/^#\|/.test(line)) return [];
      if (!line.startsWith('#,')) return [line];
      const flags = line.slice(2).split(',').map(flag => flag.trim()).filter(flag => flag && flag !== 'fuzzy');
      return flags.length ? ['#, ' + flags.join(', ') + eol] : [];
    }).join('') + body.slice(cut);
  }
  return text.slice(0, start) + body + text.slice(entry.end);
}

/** The plural forms of an entry, with numbers that use them: [{ index, examples }]. */
export function pluralForms(text, key) {
  const { entries, rule } = read(text, (_, detail) => { throw new Error(detail); }), entry = entries.find(own => keyOf(own) === key);
  if (!entry?.plural) return undefined;
  return Array.from({ length: rule?.count ?? entry.forms.size }, (_, index) => {
    const examples = [];
    for (let n = 0; rule && n <= 200 && examples.length < 5; n++) if (rule.of(n) === index) examples.push(n);
    return { index, examples };
  });
}

/** The names that stand in place of the original texts, such as "cart.title". Null if the file has the original texts. */
export const poKeys = text => describePo(text).keys ? read(text, () => {}).entries.filter(({ context }) => !context).map(({ id }) => id.text) : null;

/** Give such a name another one. Returns null if the file does not have it, and undefined if the new one is taken. */
export function renamePo(text, old, now) {
  const { entries } = read(text, (_, detail) => { throw new Error(detail); }), own = entries.filter(({ id, context }) => id.text === old && !context);
  if (!own.length) return null;
  if (own.length > 1 || entries.some(({ id }) => id.text === now)) return undefined;
  const [start, end] = own[0].id.span;
  return text.slice(0, start) + encodePo(now) + text.slice(end);
}
