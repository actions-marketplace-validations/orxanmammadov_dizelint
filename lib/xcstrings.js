import { parseTree, printParseErrorCode } from 'jsonc-parser';
import { compose } from './composed.js';
import { edit } from './edit.js';

// Xcode's string catalogs hold every language of an app in one JSON file.
const NOT_A_CATALOG = 'Expected a string catalog with "sourceLanguage" and "strings"';
const members = node => node?.type === 'object' ? node.children.map(({ offset, children: [key, value] }) => [key.value, value, offset]) : [];
const child = (node, name) => members(node).find(([key]) => key === name)?.[1];

// A file is read once for all of its languages.
let latest;
function read(text, fail) {
  if (latest?.text === text) return latest;
  const errors = [], root = parseTree(text.replace(/^\uFEFF/, ' '), errors, { disallowComments: true, allowTrailingComma: false });
  if (errors.length) fail(errors[0].offset, printParseErrorCode(errors[0].error));
  const source = child(root, 'sourceLanguage')?.value, strings = child(root, 'strings');
  if (typeof source !== 'string' || strings?.type !== 'object') fail(0, NOT_A_CATALOG);
  const entries = new Map(), languages = new Set();
  for (const [key, entry, offset] of members(strings)) {
    if (child(entry, 'shouldTranslate')?.value === false) continue;
    const texts = new Map(members(child(entry, 'localizations')).map(([language, node, at]) => [language, localization(node, at)]));
    for (const language of texts.keys()) languages.add(language);
    entries.set(key, { offset, block: [entry.offset, entry.offset + entry.length], texts, stale: child(entry, 'extractionState')?.value === 'stale' });
  }
  languages.delete(source);
  return latest = { text, source, entries, languages: [...languages].sort() };
}

function localization(node, offset) {
  const unit = child(node, 'stringUnit');
  if (unit) {
    const value = child(unit, 'value');
    // Xcode marks a text that waits for a translator as "new".
    if (value?.type !== 'string' || child(unit, 'state')?.value === 'new') return null;
    const variables = new Map();
    for (const [name, part, at] of members(child(node, 'substitutions'))) {
      const { items } = localization(part, at) ?? {};
      if (items && [...items.values()].every(form => form.type === 'string'))
        variables.set(name, { forms: items, offset: at, number: '%arg', spec: child(part, 'formatSpecifier')?.value ?? 'lld', position: child(part, 'argNum')?.value });
    }
    if (variables.size) return compose(value.value, variables, offset);
    return { type: 'string', value: value.value, offset: value.offset, span: [value.offset, value.offset + value.length] };
  }
  const [kind, forms] = members(child(node, 'variations')).find(([name]) => name === 'plural' || name === 'device') ?? [];
  if (!kind) return null;
  const items = new Map(members(forms).map(([name, form, at]) => [name, localization(form, at)]).filter(([, form]) => form));
  return items.size ? { type: 'object', items, kind, offset } : null;
}

const same = (a, b) => a.toLowerCase().replaceAll('_', '-') === b?.toLowerCase().replaceAll('_', '-');
const spelled = (catalog, locale) => catalog.languages.find(language => same(language, locale)) ?? locale;

/** The texts of one language, as nodes like { type, value, items, offset }. Without a language, those of the source. */
export function parseStringCatalog(text, fail, locale) {
  const catalog = read(text, fail), source = locale === undefined || same(catalog.source, locale), items = new Map();
  const language = source ? catalog.source : spelled(catalog, locale);
  for (const [key, { texts, offset, stale }] of catalog.entries) {
    // Without a text of its own, the key is the text. A name such as "QUANTITY_AND_UNIT" does not show its variables.
    const node = texts.get(language) ?? (source ? { type: 'string', value: key, offset, ...(/^[^\s%]*$/.test(key) && { named: true }) } : null);
    if (node) items.set(key, stale ? { ...node, stale } : node);
  }
  return { type: 'object', items, offset: 0 };
}

/** Pairs for each language of a catalog: { source, target, locale, sourceLocale }, where both files are the same. */
export function catalogPairs(path, text) {
  const { source, languages } = read(text, (_, detail) => { throw new Error(path + ' — ' + detail); });
  return languages.map(locale => ({ source: path, target: path, locale, sourceLocale: source }));
}

// Xcode puts a space on both sides of ":" and an empty line into empty objects.
function format(value, margin = '') {
  if (Array.isArray(value)) return value.length ? '[\n' + value.map(item => margin + '  ' + format(item, margin + '  ')).join(',\n') + '\n' + margin + ']' : '[\n\n' + margin + ']';
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  const lines = Object.entries(value).map(([key, item]) => margin + '  ' + JSON.stringify(key) + ' : ' + format(item, margin + '  '));
  return '{\n' + lines.join(',\n') + '\n' + margin + '}';
}

/** Change or add the text of one language. The path is a key, followed by plural or device forms. */
export function writeStringCatalog(text, locale, path, value, model) {
  const catalog = read(text, (_, detail) => { throw new Error(detail); }), language = spelled(catalog, locale);
  const [key, ...forms] = path, { texts, block } = catalog.entries.get(key) ?? {};
  if (!texts) throw new Error('edit-failed');
  const plurals = typeof value === 'object' && { stringUnit: { state: 'translated', value: value.text }, substitutions: Object.fromEntries(Object.keys(value.variables).sort().map(name => {
    const { position, spec } = model.items.get(name);
    return [name, { ...(position && { argNum: position }), formatSpecifier: spec, variations: { plural: Object.fromEntries(
      Object.entries(value.variables[name]).sort(([a], [b]) => a < b ? -1 : 1).map(([form, words]) => [form, { stringUnit: { state: 'translated', value: words } }])) } }];
  })) };
  // A new form is of the same kind as the ones beside it.
  const kinds = [];
  for (let own = texts.get(language), model = texts.get(catalog.source), i = 0; i < forms.length; i++) {
    kinds.push((own ?? model)?.type === 'composed' ? 'substitutions' : own?.kind ?? model?.kind ?? 'plural');
    own = own?.items?.get(forms[i]);
    model = model?.items?.get(forms[i]);
  }
  const place = ['localizations', language, ...forms.flatMap((form, i) => kinds[i] === 'substitutions' ? [kinds[i], form] : ['variations', kinds[i], form]), 'stringUnit'];
  const [start, end] = block, before = text.slice(start, end), entry = JSON.parse(before), margin = '    ';
  if (format(entry, margin) !== before.replaceAll('\r\n', '\n')) {
    // Someone else's layout: change as little as possible.
    if (plurals) return edit(text, ['strings', key, 'localizations', language], plurals);
    return ['state', 'value'].reduce((result, name) => edit(result, ['strings', key, ...place, name], name === 'state' ? 'translated' : value), text);
  }
  if (plurals) place.length = 2;
  let parent = entry;
  for (const name of place) {
    if (!Object.hasOwn(parent, name)) {
      parent[name] = {};
      const sorted = Object.entries(parent).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      for (const [old] of sorted) delete parent[old];
      for (const [old, item] of sorted) parent[old] = item;
    }
    parent = parent[name];
  }
  if (plurals) {
    for (const name of Object.keys(parent)) delete parent[name];
    Object.assign(parent, plurals);
  } else Object.assign(parent, { state: 'translated', value });
  const after = format(entry, margin);
  return text.slice(0, start) + (before.includes('\r\n') || text.includes('{\r\n') ? after.replaceAll('\n', '\r\n') : after) + text.slice(end);
}
