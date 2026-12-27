import { parseTree } from 'jsonc-parser';
import { formatOf, pointer, readPair } from './check.js';
import { ManualEdit, write } from './write.js';

// Renames a key in the language files and in the code. A key is written as in the code: "cart.title".
const forms = /^(?:_ordinal)?_(?:zero|one|two|few|many|other|plural)$/;
const quoteAll = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameOf = path => path.split('/').at(-1).replace(/\.\w+$/, '');
export const renamable = path => ['json', 'arb', 'yaml', 'js', 'php', 'xml', 'strings', 'properties', 'resx'].includes(formatOf(path));

// Keys can hold dots themselves, so "a.b" is { a: { b } } or { "a.b" }. The plural forms of a text belong to it.
function find(node, key) {
  if (!node?.items || node.type === 'array') return null;
  const group = [...node.items.keys()].filter(name => typeof name === 'string');
  if (group.includes(key) || group.some(name => name.startsWith(key) && forms.test(name.slice(key.length)))) return [key];
  for (const name of group) if (key.startsWith(name + '.')) {
    const rest = find(node.items.get(name), key.slice(name.length + 1));
    if (rest) return [name, ...rest];
  }
  return null;
}
const at = (node, path) => path.reduce((own, key) => own?.items?.get(key), node);

/** Where the sources have this key: [{ source, path, space }]. "space" is the name of the file, if the key starts with it. */
export function locate(sources, key) {
  const direct = sources.flatMap(([source, node]) => { const path = find(node, key); return path ? [{ source, path, space: '' }] : []; });
  if (direct.length) return direct;
  return sources.flatMap(([source, node]) => {
    const space = [':', '.', '/'].map(sign => nameOf(source) + sign).find(start => key.startsWith(start)), path = space && find(node, key.slice(space.length));
    return path ? [{ source, path, space }] : [];
  });
}

/** The new path of a key, in the way the file writes its keys. */
export function pathFor(path, key) {
  const parent = path.slice(0, -1).join('.');
  if (parent && key.startsWith(parent + '.')) {
    const rest = key.slice(parent.length + 1);
    if (!rest.includes('.') || path.at(-1).includes('.')) return [...path.slice(0, -1), rest];
  }
  return path.length === 1 && path[0].includes('.') ? [key] : key.split('.');
}

function* leaves(node, path = []) {
  if (!node.items?.size) yield [path, node];
  else for (const [key, child] of node.items) yield* leaves(child, [...path, key]);
}
const listed = (node, change = path => path) => new Map([...leaves(node)].map(([path, leaf]) => [pointer(change(path)), leaf.type + ' ' + (leaf.value ?? '')]));

// The place of a key inside its file.
function keyPlace(text, format, path, node) {
  if (['json', 'arb'].includes(format)) {
    let own = parseTree(text.replace(/^\uFEFF/, ' ')), found;
    for (const key of path) { found = own.children.find(one => one.children[0].value === key); own = found.children[1]; }
    return [found.children[0].offset + 1, found.children[0].offset + found.children[0].length - 1];
  }
  const rest = text.slice(node.at), match = (format === 'xml' || format === 'resx' ? /^<\w+[^>]*?\sname\s*=\s*(["'])(.*?)\1/s : /^(["'`])(.*?)\1/s).exec(rest);
  if (match) { const start = node.at + match[0].length - 1 - match[2].length; return [start, start + match[2].length]; }
  return rest.startsWith(path.at(-1)) ? [node.at, node.at + path.at(-1).length] : null;
}

/** One language file with the new key. Returns the text, or null if the file does not have the old one. */
export function renameIn(text, options, from, to) {
  const format = options.format, read = value => readPair(value, value, options)[1], before = read(text), parent = at(before, from.slice(0, -1)), last = from.at(-1);
  const names = [...parent?.items?.keys() ?? []].filter(name => name === last || (typeof name === 'string' && name.startsWith(last) && forms.test(name.slice(last.length))));
  if (!names.length) return null;
  const moved = new Map(names.map(name => [pointer([...from.slice(0, -1), name]), [...to.slice(0, -1), to.at(-1) + name.slice(last.length)]]));
  const change = path => { const own = moved.get(pointer(path.slice(0, from.length))); return own ? [...own, ...path.slice(from.length)] : path; };
  const wanted = listed(before, change);
  if (wanted.size !== listed(before).size || [...moved.values()].some(path => at(before, path))) throw new ManualEdit('the new key is there already');
  if (parent.duplicates?.some(({ key }) => names.includes(key))) throw new ManualEdit('the key appears twice');
  if (pointer(from.slice(0, -1)) === pointer(to.slice(0, -1))) {
    // From the end, so that the other places stay right.
    const places = names.map(name => [name, keyPlace(text, format, [...from.slice(0, -1), name], parent.items.get(name))]).sort((a, b) => b[1]?.[0] - a[1]?.[0]);
    for (const [name, place] of places) {
      if (!place) throw new ManualEdit('the key is written in another way');
      const own = to.at(-1) + name.slice(last.length), bare = !/["'`]/.test(text[place[0] - 1] ?? '');
      text = text.slice(0, place[0]) + (bare && format === 'js' && !/^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(own) ? "'" + own + "'" : own) + text.slice(place[1]);
      if (format === 'arb') text = text.replace(new RegExp('"@' + quoteAll(name) + '"(?=\\s*:)'), () => '"@' + own + '"');
    }
  } else {
    if (format === 'arb') throw new ManualEdit('this file has no groups');
    const old = [...leaves(before)].filter(([path]) => moved.has(pointer(path.slice(0, from.length))));
    for (const [path, leaf] of old) {
      if (leaf.type !== 'string' || path.some(key => typeof key !== 'string')) throw new ManualEdit('it has a list or a value that is no text');
      text = write(text, text, options, change(path), leaf.value);
    }
    for (const name of names) {
      let path = [...from.slice(0, -1), name];
      // An empty group goes too.
      if (format === 'json') while (path.length > 1 && at(read(text), path.slice(0, -1)).items.size === 1) path = path.slice(0, -1);
      text = write(text, text, options, path);
    }
  }
  const now = listed(read(text));
  if (now.size !== wanted.size || [...now].some(([key, value]) => wanted.get(key) !== value)) throw new ManualEdit('the file has a shape that only a person can edit');
  return text;
}

const call = /(?:(?<![\w$])(?:\$?tc?|\$?te|trans|trans_choice|__|translate|@lang|@choice|has|exists|I18n\.t|i18n\.t|NSLocalizedString|LocalizedStringKey|LocalizedStringResource|getMessage|getString|GetString|formatMessage)\(\s*|(?<![\w$])String\(\s*localized:\s*|\b[lL]ocalizer\[\s*|\bi18nKey=\{?\s*|\bkeypath=|\b(?:id|defaultMessage)[:=]\s*\{?\s*|\bv-t=["']?)$/;
const data = /\.(?:sql|csv|tsv|json|ya?ml|toml)$/i, generated = /app_localizations\w*\.dart$|\.g\.dart$|\.Designer\.(?:cs|vb)$/i;
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/**
 * The key in one file of code. "spelled" has pairs [old, new] of the ways to write it, "loose" is false if a plain spelling can be another text.
 * Returns { text, changed: [{ line, sure }], left: [line] }. Left are places that a person has to look at.
 */
export function renameCode(path, text, spelled, { format, path: own }, to) {
  const changed = [], left = new Set(), edits = [];
  const taken = index => edits.some(([start, end]) => index >= start && index < end);
  const plan = (start, end, value, sure) => { if (!taken(start)) { edits.push([start, end, value]); changed.push({ line: lineOf(text, start), sure }); } };
  if (generated.test(path)) return { text, changed, left: [] };
  const fixed = !data.test(path);
  for (const [old, now] of spelled) {
    if (!text.includes(old)) continue;
    // The key itself, or a longer one that starts with it.
    for (const match of text.matchAll(new RegExp('(["\'`])' + quoteAll(old) + '(?=\\1|\\.[\\p{L}\\p{N}_.-]+\\1)', 'gu'))) {
      const start = match.index + 1, sure = call.test(text.slice(Math.max(0, match.index - 60), match.index)) || /^["']\.(?:localized|tr|i18n)\b/.test(text.slice(start + old.length, start + old.length + 14));
      if (fixed && (sure || /[.:]/.test(old))) plan(start, start + old.length, now, sure);
      else if (sure || /[.:_]/.test(old)) left.add(lineOf(text, start));
    }
    // `cart.${name}` and 'cart.' + name
    for (const match of text.matchAll(new RegExp('["\'`]' + quoteAll(old) + '[._](?:\\$\\{|#\\{|\\{\\$|["\'`]\\s*[+.])', 'g'))) left.add(lineOf(text, match.index));
    if (/[.:]/.test(old)) for (const match of text.matchAll(new RegExp('(?<![\\p{L}\\p{N}_.$-])' + quoteAll(old) + '(?![\\p{L}\\p{N}_-])', 'gu'))) if (!taken(match.index)) left.add(lineOf(text, match.index));
  }
  const last = own.at(-1), next = to.at(-1), name = '(' + quoteAll(last) + ')(?![\\p{L}\\p{N}_])';
  const members = { xml: '(?:\\bR\\.(?:string|plurals)\\.|@(?:string|plurals)/)', arb: '(?:\\b(?:AppLocalizations|S)\\.of\\(\\w+\\)[!?]?\\.|\\b(?:l10n|localizations?|loc)[!?]?\\.)', resx: '\\b\\w*(?:Resources?|Strings?|Texts?|Messages?)\\.' }[format];
  if (members) for (const match of text.matchAll(new RegExp('(' + members + ')' + name, 'gu'))) { const start = match.index + match[1].length; plan(start, start + last.length, next, true); }
  // useTranslations('cart') and t('title')
  for (let i = 1; i < own.length; i++) {
    const group = own.slice(0, i).join('.'), rest = own.slice(i).join('.');
    if (!new RegExp('["\'`]' + quoteAll(group) + '["\'`]').test(text)) continue;
    for (const match of text.matchAll(new RegExp('["\'`]' + quoteAll(rest) + '["\'`]', 'g'))) if (call.test(text.slice(Math.max(0, match.index - 60), match.index))) left.add(lineOf(text, match.index));
  }
  for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0])) text = text.slice(0, start) + value + text.slice(end);
  const done = new Set(changed.map(({ line }) => line));
  return { text, changed: changed.sort((a, b) => a.line - b.line), left: [...left].filter(line => !done.has(line)).sort((a, b) => a - b) };
}

/** The ways to write this key in code, as [old, new]. "alone" tells that no other file has the same key. */
export function spellings({ source, path, space }, to, alone) {
  const old = path.join('.'), now = to.join('.'), name = nameOf(source), signs = [':', '/', ...(formatOf(source) === 'php' || space.endsWith('.') ? ['.'] : [])];
  return [...signs.map(sign => [name + sign + old, name + sign + now]), ...(alone ? [[old, now]] : [])];
}
