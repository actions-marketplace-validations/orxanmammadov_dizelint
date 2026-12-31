import { parseTree } from 'jsonc-parser';
import { formatOf, pointer, languageAbove, readPair } from './check.js';
import { blocksOf, inIntl, isIntl, readOthers, smallest } from './intl.js';
import { poKeys, renamePo } from './po.js';
import { ManualEdit, write } from './write.js';
import { renameXliff, xliffKeys } from './xliff.js';

// Renames a key in the language files and in the code. A key is written as in the code: "cart.title".
const forms = /^(?:_ordinal)?_(?:zero|one|two|few|many|other|plural)$/;
const quoteAll = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameOf = path => path.split('/').at(-1).replace(/\.\w+$/, '');
export const renamable = path => ['json', 'arb', 'yaml', 'js', 'php', 'xml', 'strings', 'properties', 'resx', 'stringsdict', 'xcstrings'].includes(formatOf(path));
/** Files that bring their original texts along. Some have names such as "cart.title" in their place. */
export const twoSided = path => /\.(?:po|xliff?|xlf)$/i.test(path);
/** The keys of these files, in the shape of readSources(). */
export function readKeys(paths, read) {
  return paths.flatMap(path => {
    let keys;
    try { keys = (/\.po$/i.test(path) ? poKeys : xliffKeys)(read(path)); } catch { return []; }
    return keys ? [[path, { type: 'object', items: new Map(keys.map(key => [key, { type: 'string', value: key }])) }]] : [];
  });
}
/** Can a text go to another file? Only these ask for a text with the name of its file. */
export const movable = path => ['json', 'yaml', 'js', 'php'].includes(formatOf(path));
/** iOS reads these by itself. */
export const ofSystem = path => /(?:^|\/)(?:InfoPlist|AppShortcuts|Intents)\.(?:strings|stringsdict|xcstrings)$/.test(path);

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
    // "settings.list.title" can be the text "title" in settings/list.json.
    const folders = source.replace(/\.\w+$/, '').split('/').slice(-4), space = [':', '.', '/'].map(sign => nameOf(source) + sign).find(start => key.startsWith(start)) ?? folders.map((_, i) => folders.slice(i).join('.') + '.').find(start => key.startsWith(start)), path = space && find(node, key.slice(space.length));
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

/** The path of a new key in this file, which has groups or keys such as "cart.title". */
export function pathIn(node, key) {
  const flat = [...node.items.keys()].some(name => typeof name === 'string' && /[^\s.]\.[^\s.]/.test(name)), grouped = [...node.items.values()].some(child => child.type === 'object');
  return flat && !grouped ? [key] : key.split('.');
}

function* leaves(node, path = []) {
  if (!node.items?.size) yield [path, node];
  else for (const [key, child] of node.items) yield* leaves(child, [...path, key]);
}
const listed = (node, change = path => path) => new Map([...leaves(node)].map(([path, leaf]) => [pointer(change(path)), leaf.type + ' ' + (leaf.value ?? '')]));

// The place of a key inside its file.
function keyPlace(text, format, path, node) {
  if (['json', 'arb', 'xcstrings'].includes(format)) {
    if (format === 'xcstrings') path = ['strings', ...path];
    let own = parseTree(text.replace(/^\uFEFF/, ' ')), found;
    for (const key of path) { found = own.children.find(one => one.children[0].value === key); own = found.children[1]; }
    return [found.children[0].offset + 1, found.children[0].offset + found.children[0].length - 1];
  }
  const rest = text.slice(node.at), match = format === 'stringsdict' ? /^(<key>)([^<]*)/.exec(rest) : (format === 'xml' || format === 'resx' ? /^<\w+[^>]*?\sname\s*=\s*(["'])(.*?)\1/s : /^(["'`])(.*?)\1/s).exec(rest);
  if (match) { const start = node.at + match[0].length - (format === 'stringsdict' ? 0 : 1) - match[2].length; return [start, start + match[2].length]; }
  return rest.startsWith(path.at(-1)) ? [node.at, node.at + path.at(-1).length] : null;
}

/** One language file with the new key. Returns the text, or null if the file does not have the old one. */
export function renameIn(text, options, from, to) {
  if (options.format === 'xcstrings') return renameInCatalog(text, from, to);
  if (['po', 'xliff'].includes(options.format)) {
    const after = (options.format === 'po' ? renamePo : renameXliff)(text, from.join('.'), to.join('.'));
    if (after === undefined) throw new ManualEdit('the new key is there already, or the old one appears twice');
    return after;
  }
  const format = options.format, read = value => readPair(value, value, options)[1], before = read(text), parent = at(before, from.slice(0, -1)), last = from.at(-1);
  const names = [...parent?.items?.keys() ?? []].filter(name => name === last || (typeof name === 'string' && name.startsWith(last) && forms.test(name.slice(last.length))));
  if (!names.length) return null;
  if (format === 'stringsdict' && names[0] !== last) return null;
  const moved = new Map(names.map(name => [pointer([...from.slice(0, -1), name]), [...to.slice(0, -1), to.at(-1) + name.slice(last.length)]]));
  const change = path => { const own = moved.get(pointer(path.slice(0, from.length))); return own ? [...own, ...path.slice(from.length)] : path; };
  const wanted = listed(before, change);
  if (wanted.size !== listed(before).size || [...moved.values()].some(path => at(before, path))) throw new ManualEdit('the new key is there already');
  if (parent.duplicates?.some(({ key }) => names.includes(key))) throw new ManualEdit('the key appears twice');
  if (pointer(from.slice(0, -1)) === pointer(to.slice(0, -1))) {
    const top = [languageAbove(text, text, options) ?? []].flat();
    // From the end, so that the other places stay right.
    const places = names.map(name => [name, keyPlace(text, format, [...top, ...from.slice(0, -1), name], parent.items.get(name))]).sort((a, b) => b[1]?.[0] - a[1]?.[0]);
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
    text = takeOut(text, options, names.map(name => [...from.slice(0, -1), name]));
  }
  const now = listed(read(text));
  if (now.size !== wanted.size || [...now].some(([key, value]) => wanted.get(key) !== value)) throw new ManualEdit('the file has a shape that only a person can edit');
  return text;
}

function takeOut(text, options, paths) {
  for (let path of paths) {
    // An empty group goes too.
    if (options.format === 'json') while (path.length > 1 && at(readPair(text, text, options)[1], path.slice(0, -1)).items.size === 1) path = path.slice(0, -1);
    text = write(text, text, options, path);
  }
  return text;
}

// All languages of a string catalog are below the key, so only the key changes.
function renameInCatalog(text, [old], [now]) {
  const { sourceLanguage, strings } = JSON.parse(text.replace(/^\uFEFF/, '')), entry = strings[old];
  if (!entry) return null;
  if (Object.hasOwn(strings, now)) throw new ManualEdit('the new key is there already');
  if (!entry.localizations?.[sourceLanguage]) throw new ManualEdit('the key is the original text itself, so another key would change what people read');
  const [start, end] = keyPlace(text, 'xcstrings', [old]), after = text.slice(0, start) + now + text.slice(end), read = JSON.parse(after.replace(/^\uFEFF/, '')).strings;
  const expected = Object.entries(strings).map(([key, value]) => [key === old ? now : key, value]);
  if (JSON.stringify(Object.entries(read)) !== JSON.stringify(expected)) throw new ManualEdit('the key appears twice');
  return after;
}

/**
 * Move a text with its plural forms into another file of the same language. "place" is the original of that file, for the order of its texts.
 * Returns [the file without it, the file with it], or null if the first one does not have the text.
 */
export function moveTo(text, other, place, options, from, to) {
  const before = readPair(text, text, options)[1], parent = at(before, from.slice(0, -1)), last = from.at(-1);
  const names = [...parent?.items?.keys() ?? []].filter(name => name === last || (typeof name === 'string' && name.startsWith(last) && forms.test(name.slice(last.length))));
  if (!names.length) return null;
  if (parent.duplicates?.some(({ key }) => names.includes(key))) throw new ManualEdit('the key appears twice');
  for (const name of names) {
    const own = [...to.slice(0, -1), to.at(-1) + name.slice(last.length)];
    if (at(readPair(other, other, options)[1], own)) throw new ManualEdit('the new key is there already');
    for (const [path, leaf] of leaves(parent.items.get(name))) {
      if (leaf.type !== 'string' || path.some(key => typeof key !== 'string')) throw new ManualEdit('it has a list or a value that is no text');
      other = write(place ?? other, other, options, [...own, ...path], leaf.value);
    }
  }
  return [takeOut(text, options, names.map(name => [...from.slice(0, -1), name])), other];
}

// const { t } = useTranslation('cart') tells i18next that t('title') is a text of the file "cart".
const hook = /(?<![\w$.])useTranslation\b/g;
const useOf = /^useTranslation(?:<[^<>]*>)?\(\s*(?:(\[\s*)?(["'`])([\w./-]+)\2([^()]*))?\)/;
/** Is "cart:title" no name of a file and a key here? One call can say so for itself. */
export const withoutColon = text => [...text.matchAll(/\bnsSeparator\s*[:=](?!=)(?!\s*(["'`]):\1)/g)].some(({ index }) => !/(?<![\w$])t\w*\([^()]*$/.test(text.slice(Math.max(0, index - 200), index)));
/** Does this file of code say where its keys are? */
export const hooked = text => /(?<![\w$.])useTranslation\s*[<(]/.test(text) && /\bfrom\s*["'][^"']*i18next[^"']*["']/.test(text);
function readHooks(text) {
  const all = [];
  for (const { index } of text.matchAll(hook)) {
    const match = useOf.exec(text.slice(index, index + 400));
    if (!match) { if (/^useTranslation\s*[<(]/.test(text.slice(index, index + 20))) all.push({ index }); continue; }
    const [raw, list, quote, space, rest = ''] = match, before = text.slice(Math.max(0, index - 200), index);
    const names = /\b(?:const|let|var)\s*(?:\{([^{}]*)\}|\[([^[\]]*)\]|([\w$]+))\s*=\s*(?:await\s+)?$/.exec(before);
    // { t }, { t: tCart, i18n } or [t, i18n].
    const name = names && (names[1] !== undefined ? /(?:^|,)\s*t\s*(?::\s*([\w$]+))?\s*(?:,|$)/.exec(names[1]) : null);
    const own = name ? name[1] ?? 't' : names?.[2] !== undefined ? names[2].split(',')[0].trim() : undefined;
    const start = space === undefined ? -1 : index + raw.indexOf(quote + space + quote), end = start + (space?.length ?? 0) + 2;
    const also = list ? rest.slice(0, rest.indexOf(']') + 1) : '';
    all.push({ index, from: names ? index - before.length + names.index : index, name: own, space, quote, start, end, list: !!list, others: [...also.matchAll(/["'`]([\w./-]+)["'`]/g)].map(([, one]) => one), close: end + also.length - 1, prefix: /keyPrefix/.test(rest) });
  }
  return all;
}
/** Every place in this file that gives a function this name, with the file of its texts as "space". */
export function giversOfHooks(text, name) {
  const blocks = blocksOf(text);
  if (!blocks) return [{ name, range: [0, text.length] }];
  const own = readHooks(text).filter(one => one.name === name).map(({ from, space, prefix }) => ({ name, at: from, range: smallest(blocks, from), space: prefix ? undefined : space }));
  return [...own, ...readOthers(text, blocks, name, own)];
}
// function Head({ t }) { t('title') }: the texts belong to the file that all others give it.
function inPassed(text, own, to, space, other, holds, passed) {
  const edits = [], left = [], settled = new Set(), old = own.join('.'), keys = new RegExp('(["\'`])' + quoteAll(old) + '(?:(?=\\1)|\\.([\\p{L}\\p{N}_.-]*)(?=\\1|\\$\\{))', 'gu');
  // t('title', { ns: 'cart' }) names the file itself.
  for (const match of text.matchAll(keys)) {
    const start = match.index + 1, end = match.index + match[0].length, ns = /^["'`]\s*,\s*\{(?:[^{}]*[\s,])?ns:\s*(["'`])([\w./-]+)\1[^{}]*\}/.exec(text.slice(end, end + 300));
    if (!ns || /\bkeyPrefix\b/.test(ns[0]) || !anyPlace.test(text.slice(Math.max(0, match.index - 160), match.index)) || (match[2] !== undefined && !holds(match[2], text[end] === match[1]))) continue;
    settled.add(match.index);
    if (ns[2] !== space) continue;
    if (other) left.push(start);
    else edits.push([start, start + old.length, to.join('.')]);
  }
  if (!blocksOf(text)) return { edits, left, settled };
  for (const name of new Set([...text.matchAll(/(?<![\w$.])(t(?:[A-Z]\w*)?)\(/g)].map(([, name]) => name))) {
    const givers = giversOfHooks(text, name);
    if (!givers.some(one => one.parameter)) continue;
    const place = placeOf(name);
    for (const match of text.matchAll(keys)) {
      if (settled.has(match.index)) continue;
      const start = match.index + 1, end = match.index + match[0].length;
      if (!place.test(text.slice(Math.max(0, match.index - 160), match.index)) || (match[2] !== undefined && !holds(match[2], text[end] === match[1]))) continue;
      const giver = givers.filter(({ range }) => range[0] <= start && start < range[1]).sort((a, b) => (a.range[1] - a.range[0]) - (b.range[1] - b.range[0]))[0];
      if (!giver?.parameter) continue;
      settled.add(match.index);
      const found = passed?.find(one => one.name === name && one.at === giver.at)?.space;
      if (found !== undefined && found !== space) continue;
      if (found === undefined || other || ownFile.test(text.slice(end, end + 200))) left.push(start);
      else edits.push([start, start + old.length, to.join('.')]);
    }
  }
  return { edits, left, settled };
}
const ownFile = /^["'`]\s*,\s*\{[^{}]*\b(?:ns|keyPrefix)\b/;
const anyPlace = /(?<![\w$])t(?:[A-Z]\w*)?\(\s*(?:[^()"'`,;]*[?:]\s*(?:(["'`])[^"'`]*\1\s*:\s*)?)?$/;
const placeOf = name => new RegExp('(?<![\\w$.])' + quoteAll(name) + '\\(\\s*(?:[^()"\'`,;]*[?:]\\s*(?:(["\'`])[^"\'`]*\\1\\s*:\\s*)?)?$');
/** The calls that ask for a key of the file "space": { edits: [[start, end, value]], left: [index] }. "other" is the file it moves to. */
function inHooks(text, own, to, space, other, holds, settled) {
  const edits = [], left = [], hooks = readHooks(text), here = hooks.filter(one => one.space === space || one.others?.includes(space)), wider = new Set();
  const old = own.join('.'), now = (other ? other + ':' : '') + to.join('.');
  for (const name of new Set(here.map(one => one.name).filter(Boolean))) {
    const all = hooks.filter(one => one.name === name || !one.name && one.space === undefined);
    // A function that gets "t" as a parameter can get another one.
    const given = !settled && new RegExp('(?:\\(|,)\\s*' + quoteAll(name) + '\\s*(?::[^(),]*)?(?:,[^()]*)?\\)\\s*(?::[^=>{]*)?(?:=>|\\{)').test(text);
    const known = !given && all.every(one => one.space === space && !one.prefix);
    const place = placeOf(name);
    for (const match of text.matchAll(new RegExp('(["\'`])(' + quoteAll(space) + ':)?' + quoteAll(old) + '(?:(?=\\1)|\\.([\\p{L}\\p{N}_.-]*)(?=\\1|\\$\\{))', 'gu'))) {
      const start = match.index + 1, end = match.index + match[0].length, whole = text[end] === match[1];
      if (settled?.has(match.index)) continue;
      if (!place.test(text.slice(Math.max(0, match.index - 160), match.index)) || (match[3] !== undefined && !holds(match[3], whole))) continue;
      const near = here.filter(one => one.name === name && one.index < start).at(-1);
      // t('title', { ns: 'shop' }) asks for another file.
      if (match[2]) { edits.push([start, start + match[2].length + old.length, other ? now : space + ':' + now]); if (other && near) wider.add(near); }
      else if (known && near && !ownFile.test(text.slice(end, end + 200))) { edits.push([start, start + old.length, now]); if (other) wider.add(near); }
      else left.push(start);
    }
  }
  // The page has to load the other file too.
  for (const { space: first, list, quote, start, end, others, close } of wider) if (first !== other && !others.includes(other)) {
    const added = ', ' + quote + other + quote;
    if (!list) edits.push([start, end, '[' + text.slice(start, end) + added + ']']);
    else { const last = /,?\s*$/.exec(text.slice(end, close))[0].length; edits.push([close - last, close - last, added]); }
  }
  return { edits, left };
}

const swiftUI = /(?<![\w$.])(?:Text|Label|Button|Toggle|Picker|Section|TextField|SecureField|Link|Menu|Stepper|LabeledContent|ContentUnavailableView)\(\s*$|\.(?:navigationTitle|navigationBarTitle|alert|confirmationDialog|help|accessibilityLabel|accessibilityHint)\(\s*$/;
const call = /(?:(?<![\w$])(?:\$?tc?|\$?te|trans|trans_choice|__|translate|@lang|@choice|has|exists|I18n\.t|i18n\.t|NSLocalizedString|LocalizedStringKey|LocalizedStringResource|getMessage|getString|GetString|formatMessage)\(\s*@?|(?<![\w$])String\(\s*localized:\s*|\b[lL]ocalizer\[\s*|(?<![\w$])(?:use|get)Translations\(\s*|\b(?:namespace|keyPrefix):\s*|\bi18nKey=\{?\s*|\bkeypath=|\b(?:id|defaultMessage)[:=]\s*\{?\s*|\bv-t=["']?)$/;
const data = /\.(?:sql|csv|tsv|json|ya?ml|toml)$/i, generated = /app_localizations\w*\.dart$|\.g\.dart$|\.Designer\.(?:cs|vb)$/i;
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/**
 * The key in one file of code. "node" holds the original texts. "spelled" has pairs [old, new] of the ways to write it, "loose" is false if a plain spelling can be another text.
 * Returns { text, changed: [{ line, sure }], left: [line] }. Left are places that a person has to look at.
 */
export function renameCode(path, text, spelled, { format, path: own, source, node, files = [source], other, colon = true, intl = isIntl(text), groups = [], passed, i18next = hooked(text) }, to) {
  const changed = [], left = new Set(), edits = [];
  const taken = index => edits.some(([start, end]) => index >= start && index < end);
  const plan = (start, end, value, sure) => { if (!taken(start)) { edits.push([start, end, value]); changed.push({ line: lineOf(text, start), sure }); } };
  if (generated.test(path)) return { text, changed, left: [] };
  const fixed = !data.test(path), group = node && at(node, own);
  // Is there a text or a group with this name below the key?
  const holds = (rest, whole) => {
    if (!group?.items || group.type === 'array') return false;
    const parts = (whole ? rest.replace(/\.$/, '') : rest.replace(/[^.]*$/, '').replace(/\.$/, ''));
    return !parts || find(group, parts) !== null;
  };
  const apart = new Set();
  // With next-intl, t('title') can be this key, and t('cart.title') another one.
  let settled = new Set(), open;
  if (intl && /\.[cm]?[jt]sx?$/i.test(path)) {
    const ways = [...groups.map(([from, to2]) => [[...from, ...own], [...to2, ...to]]), ...(other ? [] : [[own, to]])], inside = inIntl(text, ways, holds, passed);
    ({ settled, open } = inside);
    for (const index of inside.left) apart.add(lineOf(text, index));
    for (const [start, end, value] of inside.edits) { edits.push([start, end, value]); changed.push({ line: lineOf(text, start), sure: true }); }
  }
  // "cart.items:2" names "cart.items".
  const named = rest => holds(rest, true) || (/[:/]/.test(rest) && named(rest.replace(/[:/][^:/]*$/, '')));
  let handed;
  if (i18next && /\.[cm]?[jt]sx?$|\.vue$/i.test(path) && text.includes(own.join('.'))) {
    handed = inPassed(text, own, to, nameOf(source), other && nameOf(other), holds, passed);
    for (const index of handed.left) apart.add(lineOf(text, index));
    for (const [start, end, value] of handed.edits) plan(start, end, value, true);
    settled = new Set([...settled, ...handed.settled]);
  }
  if (/\.[cm]?[jt]sx?$|\.vue$/i.test(path) && hooked(text)) {
    const inside = inHooks(text, own, to, nameOf(source), other && nameOf(other), holds, handed && blocksOf(text) ? handed.settled : undefined);
    for (const index of inside.left) left.add(lineOf(text, index));
    for (const [start, end, value] of inside.edits) colon || !other ? plan(start, end, value, true) : left.add(lineOf(text, start));
    // Next.js loads the files of a page in another place.
    if (other) for (const match of text.matchAll(new RegExp('(?<![\\w$])(?:serverSideTranslations|loadNamespaces|getFixedT)\\([^()]*["\'`]' + quoteAll(nameOf(source)) + '["\'`][^()]*\\)', 'g'))) if (!new RegExp('["\'`]' + quoteAll(nameOf(other)) + '["\'`]').test(match[0])) apart.add(lineOf(text, match.index));
  }
  // Angular writes i18n="A note@@cart.title" and $localize`:@@cart.title:Cart`.
  if (format === 'xliff') for (const match of text.matchAll(new RegExp('@@' + quoteAll(own.join('.')) + '(?![\\p{L}\\p{N}_.-])', 'gu'))) plan(match.index + 2, match.index + match[0].length, to.join('.'), true);
  // JavaFX writes text="%cart.title".
  if (/\.fxml$/i.test(path)) for (const [old, now] of spelled) if (now !== null) for (const match of text.matchAll(new RegExp('(["\'])%' + quoteAll(old) + '(?=\\1)', 'g'))) plan(match.index + 2, match.index + match[0].length, now, true);
  let literals;
  for (const [old, now] of spelled) {
    // Regular expressions have the key as "cart\.title".
    const escaped = old.replaceAll('.', '\\.');
    if (!text.includes(old) && !text.includes(escaped)) continue;
    // The key itself, or one below it: "cart.title", `cart.${name}` and 'cart.' + name. All of a group moves, so its name can change there too.
    for (const match of text.matchAll(new RegExp('(["\'`])' + quoteAll(old) + '(?:(?=\\1)|([.:/])([\\p{L}\\p{N}_.-]*)(?=\\1|\\$\\{|#\\{|\\{\\$))', 'gu'))) {
      if (settled.has(match.index)) continue;
      const start = match.index + 1, end = match.index + match[0].length, lead = text.slice(Math.max(0, match.index - 60), match.index), whole = text[end] === match[1];
      const sure = call.test(lead) || (/\.swift$/i.test(path) && swiftUI.test(lead)) || /^["']\.(?:localized|tr|i18n)\b/.test(text.slice(end, end + 14));
      const below = match[2] !== undefined, known = below ? holds(match[3], whole) : true, joined = below && (!whole || /\.$|^$/.test(match[3]));
      if (!known && !sure) { if (/[.:]/.test(old)) left.add(lineOf(text, start)); continue; }
      if (fixed && now !== null && known && (sure || below || /[.:]/.test(old))) plan(start, start + old.length, now, sure && !joined);
      else if (sure || below || /[.:_]/.test(old)) left.add(lineOf(text, start));
    }
    const mention = '(?<![\\p{L}\\p{N}_.$-])' + old.split('.').map(quoteAll).join('\\\\?\\.');
    if (/[.:]/.test(old)) for (const match of text.matchAll(new RegExp(mention + '(?![\\p{L}\\p{N}_-])', 'gu'))) if (!taken(match.index) && !settled.has(match.index - 1)) left.add(lineOf(text, match.index));
    // A text or a regular expression that names a key of the group between other words.
    if (group?.items) {
      literals ??= [...text.matchAll(/(["'`])(?:(?!\1)[^\\\n]|\\.)*\1|\/(?:[^/\\\n]|\\.)+\/|>[^<>{}\n]+</g)].map(match => [match.index, match[0].replace(/\$\{[^{}]*\}/g, code => ' '.repeat(code.length))]);
      const below = new RegExp(mention + '((?:\\\\?[.:/][\\p{L}\\p{N}_-]+)+)', 'gu');
      for (const [start, literal] of literals) for (const match of literal.matchAll(below))
        if (!taken(start + match.index) && named(match[1].replaceAll('\\', '').slice(1))) apart.add(lineOf(text, start + match.index));
      for (const match of text.matchAll(new RegExp(mention + '[.:/]([\\p{L}\\p{N}_.-]*)\\\\?\\$\\{', 'gu'))) if (!taken(match.index) && holds(match[1], false)) apart.add(lineOf(text, match.index));
    }
  }
  const last = own.at(-1), next = to.at(-1), name = '(' + quoteAll(last) + ')(?![\\p{L}\\p{N}_])';
  const members = { xml: '(?:\\bR\\.(?:string|plurals)\\.|@(?:string|plurals)/)', arb: '(?:\\b(?:AppLocalizations|S)\\.of\\(\\w+\\)[!?]?\\.|\\b(?:l10n|localizations?|loc)[!?]?\\.)', resx: '\\b(?:\\w*(?:Resources?|Strings?|Texts?|Messages?)|' + quoteAll(nameOf(source)) + ')\\.' }[format];
  if (members) for (const match of text.matchAll(new RegExp('(' + members + ')' + name, 'gu'))) { const start = match.index + match[1].length; plan(start, start + last.length, next, true); }
  // `cart.${name}.title` can be this key too.
  const full = own.join('.');
  if (own.length > 1) for (const match of text.matchAll(/[`"']((?:[\w.:/-]*(?:\$\{[^{}`]*\}|#\{[^{}"]*\})[\w.:/-]*)+)[`"']/g)) {
    const parts = match[1].split(/\$\{[^{}`]*\}|#\{[^{}"]*\}/).map(part => part.replace(/[:/]/g, '.'));
    if (/\w{2}/.test(parts.join('')) && parts.join('').includes('.') && !taken(match.index + 1) && new RegExp('^(?:' + quoteAll(nameOf(source)) + '\\.)?' + parts.map(quoteAll).join('.+') + '$').test(full)) left.add(lineOf(text, match.index));
  }
  // import en from './en.json', then en.cart.title
  const file = '(?:' + [...new Set(files.map(file => quoteAll(file.split('/').at(-1).replace(/\.[cm]?[jt]s$/, ''))))].join('|') + ')';
  for (const [, name] of text.matchAll(new RegExp('\\bimport\\s+(?:\\*\\s+as\\s+)?([\\w$]+)\\s+from\\s+["\'][^"\']*(?:/|^)' + file + '["\']', 'g')))
    for (const match of text.matchAll(new RegExp('(?<![\\w$.])' + quoteAll(name) + '\\??\\.' + quoteAll(full) + '(?![\\w$])', 'g'))) left.add(lineOf(text, match.index));
  // useTranslations('cart') and t('title')
  for (let i = 1; i < own.length; i++) {
    const group = own.slice(0, i).join('.'), rest = own.slice(i).join('.');
    if (!new RegExp('["\'`]' + quoteAll(group) + '["\'`]').test(text)) continue;
    for (const match of text.matchAll(new RegExp('["\'`]' + quoteAll(rest) + '["\'`]', 'g'))) if (!settled.has(match.index) && call.test(text.slice(Math.max(0, match.index - 60), match.index))) left.add(lineOf(text, match.index));
  }
  for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0])) text = text.slice(0, start) + value + text.slice(end);
  const done = new Set(changed.map(({ line }) => line));
  return { text, changed: changed.sort((a, b) => a.line - b.line), left: [...new Set([...[...left].filter(line => !done.has(line)), ...apart])].sort((a, b) => a - b), open };
}

/**
 * With next-intl, the text "title" of en/settings/list.json is mostly settings.list.title. "target" is the same file in another language.
 * Returns pairs of these names for a file and the one that a text moves to.
 */
export function groupsOf(source, target, other = source) {
  const parts = path => path.replace(/\.\w+$/, '').split('/'), from = parts(source), beside = parts(target ?? ''), at = from.findIndex((part, i) => part !== beside[i]);
  if (at < 0 || at >= from.length - 1) return [];
  const own = from.slice(at + 1), next = parts(other).slice(at + 1), camel = list => list.map(part => part.replace(/[-_](\w)/g, (_, letter) => letter.toUpperCase()));
  return [[own, next], ...(camel(own).join() !== own.join() || camel(next).join() !== next.join() ? [[camel(own), camel(next)]] : [])];
}

/** The ways to write this key in code, as [old, new]. "alone" tells that no other file has the same key. Without a new one, only a person can tell. */
export function spellings({ source, path, space }, to, alone, moved = source) {
  const old = path.join('.'), now = to.join('.'), name = nameOf(source), other = nameOf(moved), signs = [':', '/', ...(formatOf(source) === 'php' || space.endsWith('.') ? ['.'] : [])];
  return [...signs.map(sign => [name + sign + old, other + sign + now]), ...(alone ? [[old, moved === source ? now : null]] : [])];
}
