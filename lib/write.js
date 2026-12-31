import { check, CatalogError, languageAbove, pointer, readPair, startsWithLanguage } from './check.js';
import { fixAll } from './fix.js';
import { edit, editAll } from './edit.js';
import { encodeXml } from './xml.js';
import { matches, outline } from './composed.js';
import { encodePlurals, encodeXmlText } from './stringsdict.js';
import { encodeString } from './strings.js';
import { writeStringCatalog } from './xcstrings.js';
import { writePo } from './po.js';
import { writeXliff } from './xliff.js';
import { encodeName, encodeProperty, isPlain } from './properties.js';
import { encodeResx, encodeResxName } from './resx.js';

/** Thrown when a file has a shape that only a person can edit. */
export class ManualEdit extends Error {}

const doubled = value => JSON.stringify(value);
const single = value => "'" + value.replace(/[\\']/g, '\\$&') + "'";
// A plain YAML word such as "no" would turn into a boolean.
const plainYaml = /^(?!(?:y|n|yes|no|on|off|true|false|null)$)\p{L}[\p{L}\p{N} _-]*(?<! )$/iu;

// Possible spellings, the closest to the old one first. The result is always read back.
function spellings(value, format, old, plain) {
  if (format === 'properties') return [encodeProperty(value, plain)];
  if (format === 'resx') return [encodeResx(value)];
  if (format === 'yaml') {
    return [...(old && !/^['"|>]/.test(old) && plainYaml.test(value) ? [value] : []),
      ...(old.startsWith("'") && !/[\r\n]/.test(value) ? ["'" + value.replaceAll("'", "''") + "'"] : []),
      // A block text ends with its line, a quoted one does not.
      doubled(value) + (/\n$/.test(old) ? '\n' : '')];
  }
  if (format === 'strings') return [encodeString(value)];
  if (format === 'stringsdict') return [encodeXmlText(value)];
  if (format === 'xml') {
    const cdata = /^\s*<!\[CDATA\[/.test(old);
    // "<b>" can be markup or, as "&lt;b&gt;", text for later.
    const tags = !value.replace(/<\/?[a-z][^<>]*>/gi, '').includes('<');
    const both = [...(tags ? [encodeXml(value, true)] : []), encodeXml(value, false)];
    return cdata ? ['<![CDATA[' + encodeXml(value, true).replaceAll('&amp;', '&') + ']]>'] : old.includes('&lt;') ? both.reverse() : both;
  }
  if (format === 'php') return [old.startsWith('"') ? '"' + value.replace(/[\\"$]/g, '\\$&').replaceAll('\n', '\\n').replaceAll('\r', '\\r') + '"' : single(value)];
  if (old.startsWith('"')) return [doubled(value)];
  if (old.startsWith('`')) return ['`' + value.replace(/[\\`]|\$(?=\{)/g, '\\$&').replaceAll('\r', '\\r') + '`'];
  return [single(value).replaceAll('\n', '\\n').replaceAll('\r', '\\r')];
}

function keyFor(key, format) {
  if (format === 'php') return single(key) + ' => ';
  if (format === 'js') return (/^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(key) ? key : single(key)) + ': ';
  return (plainYaml.test(key) && !key.includes(' ') ? key : doubled(key)) + ': ';
}

function added(keys, value, format, indent, eol, quote, element) {
  const [key, ...rest] = keys;
  if (typeof value === 'object') return encodePlurals(key, value, value.model, indent, /^[ \t]+/.exec(indent)?.[0] ?? '\t', eol);
  // "quote" tells whether the file has escapes in place of letters.
  if (format === 'properties') return encodeName(key, quote) + (element ?? '=') + encodeProperty(value, quote);
  if (format === 'resx') return '<data name="' + encodeResxName(key) + '" xml:space="preserve">' + eol + indent + '  <value>' + encodeResx(value) + '</value>' + eol + indent + '</data>';
  if (format === 'strings') return encodeString(key) + ' = ' + encodeString(value) + ';';
  if (format === 'stringsdict') return '<key>' + encodeXmlText(key) + '</key>' + eol + indent + '<string>' + encodeXmlText(value) + '</string>';
  if (format === 'xml') {
    const name = key.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    if (element === 'item') return '<item quantity="' + name + '">' + spellings(value, format, '')[0] + '</item>';
    if (!rest.length) return '<string name="' + name + '">' + spellings(value, format, '')[0] + '</string>';
    return '<plurals name="' + name + '">' + eol + indent + '    ' + added(rest, value, format, indent, eol, quote, 'item') + eol + indent + '</plurals>';
  }
  if (!rest.length) return keyFor(key, format) + spellings(value, format, quote)[0];
  if (format === 'yaml') return keyFor(key, format).trim() + eol + indent + '  ' + added(rest, value, format, indent + '  ', eol, quote);
  const inner = added(rest, value, format, indent, eol, quote);
  return keyFor(key, format) + (format === 'php' ? '[' + inner + ']' : '{ ' + inner + ' }');
}

function* leaves(node, path = []) {
  if (!node.items?.size) yield [pointer(path), node.type + ' ' + (node.value ?? '')];
  else for (const [key, child] of node.items) yield* leaves(child, [...path, key]);
}

// Only the chosen message may differ afterwards.
function onlyChanged(before, after, path, value) {
  let node = after;
  for (const key of path) node = node?.items?.get(key);
  if (typeof value === 'object' ? !matches(node, value) : node?.type !== 'string' || node.value !== value) return false;
  const own = pointer(path), old = new Map(leaves(before)), now = new Map(leaves(after));
  old.delete(own);
  for (const name of now.keys()) if (name === own || name.startsWith(own + '/')) now.delete(name);
  // An object without keys disappears from this list when it gets its first one.
  for (let at = path.length - 1; at >= 0; at--) if (old.get(pointer(path.slice(0, at))) === 'object ') old.delete(pointer(path.slice(0, at)));
  return old.size === now.size && [...old].every(([key, text]) => now.get(key) === text);
}

const above = (source, target, options) => [languageAbove(source, target, options) ?? []].flat();

/**
 * Return the target text with one message changed or added, keeping everything else.
 * Options are those of check(). Without a value the key is removed. A new text with Apple plurals is
 * { text, variables: { name: { one, other } } }, see pluralOutline().
 */
export function write(source, target, options, path, value) {
  const format = options.targetFormat ?? options.format ?? 'json';
  // A new Rails file needs its language above the first text.
  if (format === 'yaml' && options.format === format && options.locale && value !== undefined && !target.trim() && startsWithLanguage(source, options.sourceLocale)) {
    const text = options.locale + ':\n' + write('', '', options, path, value).replace(/^(?=[^\r\n])/gm, '  ');
    let node = readPair(source, text, options)[1];
    for (const key of path) node = node?.items?.get(key);
    if (node?.value !== value) throw new ManualEdit('Add this value by hand');
    return text;
  }
  if (['json', 'arb'].includes(format)) return edit(target, [...above(source, target, options), ...path], value);
  if (format === 'xcstrings') {
    // A text goes with all of its languages.
    if (value === undefined && path.length === 1) return edit(target, ['strings', path[0]]);
    const [{ items: originals }, { items }] = readPair(source, target, options);
    if (value && typeof value === 'object') {
      const model = originals.get(path[0]);
      if (path.length !== 1 || items.has(path[0]) || model?.type !== 'composed') throw new ManualEdit('Edit this value by hand');
      const text = writeStringCatalog(target, options.locale, path, value, model);
      if (!onlyChanged({ type: 'object', items }, readPair(text, text, options)[1], path, value)) throw new ManualEdit('Edit this value by hand');
      return text;
    }
    if (value === undefined || (path.length === 1 && items.get(path[0])?.type === 'composed')) throw new ManualEdit('Edit this value by hand');
    return writeStringCatalog(target, options.locale, path, value);
  }
  if (['po', 'xliff'].includes(format)) {
    const own = source === target, text = typeof value === 'object' ? undefined : (format === 'po' ? writePo : writeXliff)(target, path, value);
    if (text === undefined || !(value === undefined ? !readPair(text, text, options)[1].items.has(path[0]) : onlyChanged(readPair(source, target, options)[1], readPair(own ? text : source, text, options)[1], path, value))) throw new ManualEdit('Edit this value by hand');
    return text;
  }
  const [reference, before] = readPair(source, target, options);
  if (value === undefined) return remove(source, target, options, before, path);
  const plurals = typeof value === 'object';
  if (plurals && (format !== 'stringsdict' || path.length !== 1 || before.items.has(path[0]) || reference.items.get(path[0])?.type !== 'composed')) throw new ManualEdit('Edit this value by hand');
  if (plurals) value = { ...value, model: reference.items.get(path[0]) };
  if (format === 'stringsdict' && path.length !== 3 && !plurals) throw new ManualEdit('Edit this value by hand');
  for (const { start, end, text: own } of attemptsFor(target, format, path, value, reference, before)) {
    const text = target.slice(0, start) + own + target.slice(end);
    try { if (onlyChanged(before, readPair(source, text, options)[1], path, value)) return text; }
    catch (error) { if (!(error instanceof CatalogError)) throw error; }
  }
  throw new ManualEdit('Edit this value by hand');
}

// The ways to write a value, the best one first: { start, end, text }. "again" is what follows for the next text in the same place.
function attemptsFor(target, format, path, value, reference, before) {
  const plurals = typeof value === 'object', attempts = [], put = (start, end, text, more) => attempts.push({ start, end, text, ...more });
  let node = before, original = reference, depth = 0;
  while (depth < path.length && node.items?.has(path[depth])) {
    const key = path[depth++];
    node = node.items.get(key);
    original = original?.items?.get(key);
  }
  if (depth === path.length) {
    if (!node.span) throw new ManualEdit('This value is code');
    const [start, end] = node.span;
    if (target.slice(start, end).includes('<xliff:')) throw new ManualEdit('Edit this value by hand');
    for (const text of spellings(value, format, target.slice(start, end), isPlain(target))) put(start, end, text);
  } else {
    const keys = path.slice(depth);
    if (node.type !== 'object' || keys.some(key => typeof key !== 'string')) throw new ManualEdit('Add this value by hand');
    const eol = target.includes('\r\n') ? '\r\n' : '\n';
    const quote = format === 'properties' ? isPlain(target) : format !== 'yaml' && target.split('"').length > target.split("'").length ? '"' : "'";
    const comma = ['yaml', 'xml', 'strings', 'stringsdict', 'properties', 'resx'].includes(format) ? '' : ',';
    const sign = format === 'properties' ? /^[^#!\s=:\\][^\s=:\\]*([ \t]*[=:][ \t]*)/m.exec(target)?.[1] : undefined;
    // Keep the order of the source: go in front of the next key that both files have.
    const order = [...original?.items?.keys() ?? []];
    const last = [...node.items.keys()].at(-1), place = order.indexOf(keys[0]);
    // The source has no "few" or "many". They belong before "other".
    const after = place >= 0 ? order.slice(place + 1).find(key => node.items.has(key))
      : /^(?:zero|one|two|few|many)$/.test(keys[0]) && node.items.has('other') ? 'other' : undefined;
    const next = after ?? last;
    if (plurals && after === undefined && node.end !== undefined) {
      // Behind the last message, in front of "</dict>".
      const start = target.lastIndexOf('\n', node.end - 1) + 1, own = /^[ \t]*$/.test(target.slice(start, node.end));
      const margin = /\n([ \t]+)<key>/.exec(target)?.[1] ?? '\t', at = own ? start : node.end;
      put(at, at, (own ? '' : eol) + margin + added(keys, value, format, margin, eol, quote) + eol);
    }
    if (next !== undefined) {
      const { lead, at: start, span, close = span?.[1] } = node.items.get(next), at = lead ?? start;
      const margin = target.slice(target.lastIndexOf('\n', at - 1) + 1, at);
      const own = !margin.trim();
      if (after === undefined && own && span && target[span[1] - 1] !== '\n') {
        // Behind the last line, whose comma may be missing. If that is not possible, go in front of it.
        const end = /\r?\n|$/.exec(target.slice(close)).index + close, rest = target.slice(close, end);
        const lead = (/^\s*,/.test(rest) ? '' : comma) + rest, own = eol + margin + added(keys, value, format, margin, eol, quote, sign ?? node.element) + comma;
        put(close, end, lead + own, { again: own, order: place });
      }
      const text = added(keys, value, format, own ? margin : '', eol, quote, sign ?? node.element) + (own ? comma + eol + (format === 'strings' && /\n[ \t]*\r?\n$/.test(target.slice(0, at)) ? eol : '') + margin : format === 'xml' ? '' : format === 'strings' ? ' ' : ', ');
      put(at, at, text, { again: text, order: place });
    } else if (node.inside !== undefined) {
      const margin = /^[ \t]*/.exec(target.slice(target.lastIndexOf('\n', node.inside - 1) + 1))[0];
      const rest = target.slice(node.inside);
      put(node.inside, node.inside, eol + margin + (format === 'xml' ? '    ' : '  ') + added(keys, value, format, margin + (format === 'xml' ? '    ' : '  '), eol, quote, node.element) + comma +
        (/^[ \t]*\r?\n/.test(rest) ? '' : eol + margin));
    } else if (!before.items.size) put(0, target.length, target.replace(/^\{\s*\}\s*$/m, '').replace(/(?<=[^\n])$/, eol) + added(keys, value, format, '', eol, quote) + eol);
  }
  return attempts;
}

/**
 * The same as write() for one text after the other. "items" are [path, value], and "source" is undefined if the target is the source itself.
 * Returns { text, failed: Map of index to error }.
 */
export function writeAll(source, target, options, items) {
  const format = options.targetFormat ?? options.format ?? 'json', failed = new Map();
  if (['json', 'arb'].includes(format)) {
    const top = above(source ?? target, target, options);
    return editAll(target, top.length ? items.map(([path, value]) => [[...top, ...path], value]) : items);
  }
  const one = i => { try { target = write(source ?? target, target, options, ...items[i]); } catch (error) { failed.set(i, error); } };
  const together = ['xml', 'strings', 'properties', 'resx', 'yaml', 'php', 'js'].includes(format) && source !== undefined && target.trim();
  for (let i = 0; i < items.length;) {
    // As many as one look at the file is enough for.
    const places = new Map(), paths = new Set(), first = i;
    let reference, before;
    if (together) {
      try { [reference, before] = readPair(source, target, options); } catch (error) { if (!(error instanceof CatalogError)) throw error; }
      if (before) for (; i < items.length; i++) {
        const [path, value] = items[i], own = pointer(path), group = path.slice(0, -1).reduce((node, key) => node?.items?.get(key), before);
        if (typeof value !== 'string' || paths.has(own) || group?.type !== 'object') break;
        let plan;
        try { [plan] = attemptsFor(target, format, path, value, reference, before); } catch (error) { if (!(error instanceof ManualEdit)) throw error; }
        if (!plan) break;
        const id = plan.start + ':' + plan.end, same = places.get(id);
        // In the order of the source, each new text goes behind the one before.
        if (plan.again === undefined ? same || !group.items.has(path.at(-1)) : plan.order < 0 || same && !(same.group === group && same.order < plan.order)) break;
        if (same) { same.text += plan.again; same.order = plan.order; } else places.set(id, { ...plan, group });
        paths.add(own);
      }
    }
    if (i - first < 2) { i = first; one(i++); continue; }
    const list = [...places.values()].sort((a, b) => a.start - b.start || a.end - b.end);
    let text = '', at = 0, right = true;
    for (const place of list) { right &&= place.start >= at; text += target.slice(at, place.start) + place.text; at = place.end; }
    text += target.slice(at);
    try { right &&= onlyThese(before, readPair(source, text, options)[1], new Map(items.slice(first, i).map(([path, value]) => [pointer(path), value]))); }
    catch (error) { if (!(error instanceof CatalogError)) throw error; right = false; }
    if (right) target = text;
    else for (let k = first; k < i; k++) one(k);
  }
  return { text: target, failed };
}
function onlyThese(before, after, values) {
  const old = new Map(leaves(before)), now = new Map(leaves(after));
  for (const [own, value] of values) old.set(own, 'string ' + value);
  return old.size === now.size && [...old].every(([key, text]) => now.get(key) === text);
}

const repeats = node => (node.duplicates?.length ?? 0) + [...node.items?.values() ?? []].reduce((sum, child) => sum + repeats(child), 0);

// Remove a key, or the first of two equal keys, which nothing uses.
function remove(source, target, options, before, path) {
  const key = path.at(-1), own = pointer(path);
  let parent = before;
  for (const name of path.slice(0, -1)) parent = parent?.items?.get(name);
  const twice = parent?.duplicates?.find(item => item.key === key), node = twice ? twice.place : parent?.items?.get(key);
  if (!node) throw new ManualEdit('Remove this key by hand');
  const inside = name => !twice && (name === own || name.startsWith(own + '/'));
  const old = new Map([...leaves(before)].filter(([name]) => !inside(name))), count = repeats(before);
  const format = options.targetFormat ?? options.format, shell = { js: ['export default {', '\n}'], php: ['<?php return [', '\n];'] }[format];
  // Code after the texts is not read, so make sure that whole entries go.
  function whole(from, to) {
    if (!shell) return true;
    const alone = shell[0] + target.slice(from, to).replace(/^\s*,/, '') + shell[1];
    try { return [...readPair(alone, alone, options)[1].items.keys()].join() === String(key); } catch (error) { if (error instanceof CatalogError) return false; throw error; }
  }
  function without(from, to) {
    const text = target.slice(0, from) + target.slice(to);
    return whole(from, to) && right(text) ? text : null;
  }
  function right(text) {
    let after;
    try { [, after] = readPair(source, text, options); } catch (error) { if (error instanceof CatalogError) return false; throw error; }
    // A folder of keys may be empty now.
    const now = [...leaves(after)].filter(([name, value]) => !(value === 'object ' && own.startsWith(name)));
    return repeats(after) === (twice ? count - 1 : count) && now.length === old.size && now.every(([name, value]) => old.get(name) === value);
  }
  const at = node.lead ?? node.at, start = target.lastIndexOf('\n', at - 1) + 1;
  if (/^[ \t\uFEFF]*$/.test(target.slice(start, at))) {
    // Whole lines, as few as possible.
    const first = target[start] === '\uFEFF' ? start + 1 : start;
    for (let end = Math.max(at, (node.span?.[1] ?? 0) - 1), lines = 0; end < target.length && lines < 60; lines++) {
      const next = target.indexOf('\n', end);
      end = next < 0 ? target.length : next + 1;
      // Keep one empty line between two texts.
      const gap = /(?:^|\n)[ \t]*\r?\n$/.test(target.slice(0, first)) ? /^(?:[ \t]*\r?\n)?/.exec(target.slice(end))[0].length : 0;
      const text = without(first, end + gap);
      if (text !== null) return text;
    }
  }
  if (!twice) {
    // Several keys share a line: up to the next one, or from the end of the one before.
    const beside = [...parent.items.values()], i = beside.indexOf(node), next = beside[i + 1], previous = beside[i - 1];
    const ranges = [];
    if (next) ranges.push([at, next.lead ?? next.at]);
    if (previous?.span && node.span) ranges.push([previous.span[1], node.span[1]]);
    for (const range of ranges) {
      const text = without(...range);
      if (text !== null) return text;
    }
  }
  // A group without its last text would be empty, so it goes too.
  if (!twice && path.length > 1 && parent.type === 'object' && parent.items.size === 1) return remove(source, target, options, before, path.slice(0, -1));
  throw new ManualEdit('Remove this key by hand');
}

/** What a missing text with Apple plurals needs, or null for other texts: { text, variables: [{ name, number, source, forms }] }. */
export function pluralOutline(source, target, options, path) {
  const [a, b] = readPair(source, target, options), node = a.items.get(path[0]);
  return path.length === 1 && node?.type === 'composed' && !b.items.has(path[0]) ? outline(node, options.locale) : null;
}

/**
 * Remove the keys that the source does not have. "wanted" picks the findings, "used" tells which keys must stay.
 * Of a group with keys that stay, only the others go. Returns { text, count, left, kept }.
 */
export function removeExtra(source, text, options, wanted = issues => issues, used = () => false) {
  const [, target] = readPair(source, text, options), kept = [], paths = [];
  // Can this key go completely? If not, collect what can.
  function collect(node, path) {
    const inside = [...node?.type === 'object' ? node.items : []], found = [];
    if (!inside.length) {
      const place = used(path);
      if (place) kept.push([path, place]);
      return place ? [] : [path];
    }
    let whole = true;
    for (const [key, child] of inside) {
      const own = [...path, key], parts = collect(child, own);
      whole &&= parts.length === 1 && parts[0].length === own.length;
      found.push(...parts);
    }
    return whole ? [path] : found;
  }
  for (const issue of wanted(check(source, text, options).issues)) {
    if (issue.code === 'extra') paths.push(...collect(issue.path.reduce((node, key) => node?.items?.get(key), target), issue.path));
  }
  let count = 0, left = 0;
  for (const path of paths) {
    try { text = write(source, text, options, path); count++; }
    catch (error) { if (!(error instanceof ManualEdit)) throw error; left++; }
  }
  return { text, count, left, kept };
}

/** Apply the suggestion of one finding. */
export function applySuggestion(source, target, options, issue) {
  const { text, count } = fixAll(source, target, options, issues => issues.filter(i => i.pointer === issue.pointer && i.code === issue.code));
  return count ? text : write(source, target, options, issue.path, issue.suggestion);
}
