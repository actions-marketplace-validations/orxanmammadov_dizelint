import { variablesOf } from './tokens.js';

// Compares the variables that the code hands over with the ones in the text. A call counts only
// if everything it hands over is written in the call itself, so "t('key', values)" is left alone.
const script = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?)$/i;
const string = String.raw`(?:'((?:\\.|[^'\\\n])+)'|"((?:\\.|[^"\\\n])+)"|\`((?:\\.|[^\`\\$])+)\`)`;
const call = new RegExp(String.raw`(?<![\w$])(\$?tc?|t\.rich|t\.markup|translate)\(\s*` + string, 'g');
const message = new RegExp(String.raw`(?<![\w$])formatMessage\(\s*(?=\{)`, 'g');
const element = /<(i18n-t|I18nT|i18n|FormattedMessage|Trans)(?=\s)/g;
// The text gets its values in another way, such as sprintf(t('key'), name) or t('key').replace('{name}', name).
const before = /(?:printf|format\w*|interpolate\w*|replace\w*|fill\w*|template\w*|inject\w*|parse\w*|render\w*|compile\w*)\(\s*(?:[\w$]+\.)*$/i;
const after = /^\s*[?!]?\.\s*(?:replace|replaceAll|split|format|match)\b/;
const comment = /^\s*(?:\/\/|\/?\*|#(?![\w[-])|<!--|\{\{--)/;

const unescape = text => text.replace(/\\(.)/g, '$1');
const pairsOf = { '(': ')', '[': ']', '{': '}' };

// A call or an element is short. The limit keeps broken files from taking long.
const near = (text, at) => text.slice(0, at + 8000);

/** Split "a, b)" at its commas, up to the closing bracket. Returns null for code that it cannot follow. */
function split(text, at) {
  const parts = [], open = [];
  let start = at;
  for (let i = at; i < text.length; i++) {
    const char = text[i];
    if (char === "'" || char === '"' || char === '`') {
      const end = skipString(text, i);
      if (end < 0) return null;
      i = end;
    } else if (char === '/' && text[i + 1] === '/' && text[i - 1] !== ':') { i = text.indexOf('\n', i); if (i < 0) return null; }
    else if (char === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i) + 1; if (i < 1) return null; }
    else if (pairsOf[char]) open.push(pairsOf[char]);
    else if (char === ')' || char === ']' || char === '}') {
      if (!open.length) {
        if (text.slice(start, i).trim()) parts.push(text.slice(start, i).trim());
        return { parts, end: i + 1 };
      }
      if (open.pop() !== char) return null;
    } else if (char === ',' && !open.length) { parts.push(text.slice(start, i).trim()); start = i + 1; }
  }
  return null;
}

function skipString(text, at) {
  const quote = text[at];
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === quote) return i;
    else if (text[i] === '\n' && quote !== '`') return -1;
    else if (quote === '`' && text[i] === '$' && text[i + 1] === '{') {
      const inner = split(text, i + 2);
      if (!inner) return -1;
      i = inner.end - 1;
    }
  }
  return -1;
}

const clean = text => text.replace(/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)+/, '');

/** Names in "{ a, b: 1 }" or places in "[a, b]". Undefined if some of them are not written there. */
function named(text) {
  const own = split(text, 1);
  if (!own || text.slice(own.end).replace(/^\s*as\s+(?:const|any)\s*$/, '').trim()) return undefined;
  const parts = own.parts.map(clean).filter(Boolean);
  if (text[0] === '[') return parts.some(part => part.startsWith('...')) ? undefined : parts.map((_, i) => String(i));
  const names = [];
  for (const part of parts) {
    const name = /^(?:([\p{L}_$][\p{L}\p{N}_$]*|\d+)|'([^']+)'|"([^"]+)")\s*(?=$|:|\()/u.exec(part);
    if (!name || ['replace', 'interpolation'].includes(name[1])) return undefined;
    const own = name[1] ?? name[2] ?? name[3], rest = part.slice(name[0].length).replace(/^\s*:\s*/, '');
    names.push(own);
    // svelte-i18n takes t('key', { values: { name } }).
    if (own === 'values') {
      const inner = rest[0] === '{' && named(rest);
      if (!inner) return undefined;
      names.push(...inner);
    }
  }
  return names;
}

/** What the arguments after the key hand over: { names, some }, or undefined if that is not certain. */
function fromArguments(parts) {
  let names, places = false;
  for (const part of parts.map(clean).filter(Boolean)) {
    if (part[0] === '{' || part[0] === '[') {
      const found = named(part);
      if (!found) return undefined;
      names = [...names ?? [], ...found];
    } else if (names) names.push('n', 'count');
    // A string is a default text or a language, or the value of {0}.
    else if (/^(['"`])(?:\\.|(?!\1)[^\\])*\1$/s.test(part)) places = true;
    else return undefined;
  }
  return { names: names ?? [], some: names !== undefined, places };
}

/** The attributes of a tag as a Map, and where the tag ends. */
function attributes(text, at) {
  const found = new Map();
  const next = /\s*(?:(\/?>)|\{\s*\.\.\.[^}]*\}|([^\s=>/]+)(?:\s*=\s*(?=(["'{])))?)/y;
  for (next.lastIndex = at; next.lastIndex < text.length;) {
    const match = next.exec(text);
    if (!match) return null;
    if (match[1]) return { found, end: next.lastIndex, closed: match[1] === '/>' };
    if (!match[2]) { found.set('...', ''); continue; }
    if (!match[3]) { found.set(match[2], ''); continue; }
    const start = next.lastIndex;
    let end;
    if (match[3] === '{') end = split(text, start + 1)?.end;
    else end = text.indexOf(match[3], start + 1) + 1;
    if (!end) return null;
    found.set(match[2], match[3] === '{' ? text.slice(start, end) : text.slice(start + 1, end - 1));
    next.lastIndex = end;
  }
  return null;
}
const plainKey = value => value === undefined ? undefined : /^[^{]/.test(value) ? value : /^\{\s*(['"`])((?:(?!\1)[^\\$])+)\1\s*\}$/.exec(value)?.[2];
const inBraces = value => /^\{([\s\S]*)\}$/.exec(value)?.[1].trim();

function fromElement(text, tag, at) {
  const own = attributes(text, at);
  if (!own) return undefined;
  if (own.found.has('...')) return null;
  const { found } = own, vue = tag.startsWith('i18n') || tag === 'I18nT';
  const key = plainKey(found.get(tag === 'FormattedMessage' ? 'id' : tag === 'Trans' ? 'i18nKey' : tag === 'i18n' ? 'path' : 'keypath'));
  if (!key || found.has('v-bind') || found.has('tOptions')) return null;
  const close = own.closed ? own.end : text.indexOf('</' + tag + '>', own.end);
  if (close < 0) return null;
  const inside = own.closed ? '' : text.slice(own.end, close);
  if (inside.includes('<' + tag)) return null;
  const names = [];
  if (vue) {
    if ([':plural', ':places', 'places'].some(name => found.has(name))) { if (found.has(':plural')) names.push('n', 'count'); else return null; }
    if (/(?:#|v-slot:)\[|<slot\b/.test(inside)) return null;
    const slots = [...inside.matchAll(/<template\s[^>]*?(?:#|v-slot:|\bslot=")([\w.-]+)/g)].map(match => match[1]);
    names.push(...slots, ...[...inside.matchAll(/\s(?:place|slot)="([\w.-]+)"/g)].map(match => match[1]));
    // Without names the children are {0}, {1} and so on.
    const some = names.length > 0 || inside.trim() !== '';
    return { key, names, some, places: !slots.length && inside.trim() !== '' };
  }
  const values = found.get('values');
  if (values !== undefined) {
    const list = named(inBraces(values) ?? '');
    if (!list) return null;
    names.push(...list);
  }
  if (tag === 'Trans') {
    // Some projects have a component of this name that takes its values as attributes.
    names.push(...found.keys());
    for (const [, list] of inside.matchAll(/\{\{([^{}]*)\}\}/g)) names.push(...named('{' + list + '}') ?? []);
  }
  return { key, names, some: values !== undefined };
}

/** All places where this code shows a text: [{ key, line, names, some, places }]. */
export function shownTexts(path, text) {
  const found = [];
  // Laravel projects often fill the variables of a text later, in the browser.
  if (!script.test(path)) return found;
  const add = (index, entry) => found.push({ index, ...entry });
  // Code that cannot be followed this often is not code.
  let lost = 0;
  const giveUp = part => !part && ++lost > 200;
  for (const match of text.matchAll(call)) {
    const key = unescape(match[2] ?? match[3] ?? match[4]), end = match.index + match[0].length;
    const next = /^\s*([,)])/.exec(text.slice(end, end + 200));
    if (!next) continue;
    const start = end + next[0].length, args = next[1] === ')' ? { parts: [], end: start } : split(near(text, start), start);
    if (giveUp(args)) break;
    if (!args || before.test(text.slice(Math.max(0, match.index - 60), match.index)) || after.test(text.slice(args.end, args.end + 40))) continue;
    const given = fromArguments(args.parts);
    if (given) add(match.index, { key, ...given });
  }
  for (const match of text.matchAll(message)) {
    const args = split(near(text, match.index), match.index + match[0].length), first = args?.parts[0];
    if (giveUp(args)) break;
    const key = first && /[{,]\s*id:\s*(['"`])((?:(?!\1)[^\\$])+)\1\s*[,}]/.exec(first)?.[2];
    if (!key || after.test(text.slice(args.end, args.end + 40))) continue;
    const given = fromArguments(args.parts.slice(1));
    if (given) add(match.index, { key, ...given });
  }
  for (const match of text.matchAll(element)) {
    const given = fromElement(near(text, match.index), match[1], match.index + match[0].length);
    if (given === undefined && giveUp(given)) break;
    if (given) add(match.index, given);
  }
  if (!found.length) return found;
  found.sort((a, b) => a.index - b.index);
  // t('title') after useTranslations('cart') means "cart.title".
  const scopes = [...text.matchAll(/\b(?:(?:use|get)Translations?\(\s*(?:(['"])([\w.-]+)\1)?|keyPrefix:\s*(['"])([\w.-]+)\3)/g)].map(match => match[4] ?? (/Translations\(/.test(match[0]) ? match[2] : undefined)).filter(Boolean);
  const hidden = [];
  for (const start = /<!--|^[ \t]*\{?\/\*/gm, match = () => start.exec(text);;) {
    const open = match(), end = open ? text.indexOf(open[0] === '<!--' ? '-->' : '*/', start.lastIndex) : -1;
    if (end < 0) break;
    hidden.push([open.index, end]);
    start.lastIndex = end;
  }
  let line = 1, start = 0;
  return found.flatMap(({ index, ...entry }) => {
    for (let next; (next = text.indexOf('\n', start)) >= 0 && next < index;) { start = next + 1; line++; }
    return comment.test(text.slice(start, start + 200)) || hidden.some(([from, to]) => index >= from && index < to) ? [] : [{ ...entry, line, scopes: [...new Set(scopes)] }];
  });
}

/** Variables of a text that this place does not hand over. */
export function unfilled(entry, texts) {
  const wanted = new Map();
  for (const text of texts) for (const variable of variablesOf(text)) wanted.set(variable.name, variable.raw);
  const names = new Set(entry.names);
  return [...wanted].filter(([name]) => !names.has(name) && !(entry.places && /^\d+$/.test(name))).map(([, raw]) => raw);
}

/** Says what is wrong at a place in the code, for "undefined", "unfilled" and "hardcoded". */
export function describeUse({ code, missing, given, keys }) {
  if (code === 'hardcoded') return 'written in the code, so no language can translate it' + (keys ? '. The same text has the key ' + keys[0] : '');
  if (code === 'undefined') return 'the code asks for this key, but the source does not have it';
  return 'the text needs ' + missing.join(', ') + ', but the code gives ' + (given?.length ? 'only ' + given.join(', ') : 'nothing by that name');
}
