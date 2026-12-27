import { CatalogError, pointer, readPair } from './check.js';
import { fixAll } from './fix.js';
import { edit } from './edit.js';
import { encodeXml } from './xml.js';
import { encodeString } from './strings.js';
import { writeStringCatalog } from './xcstrings.js';

/** Thrown when a file has a shape that only a person can edit. */
export class ManualEdit extends Error {}

const doubled = value => JSON.stringify(value);
const single = value => "'" + value.replace(/[\\']/g, '\\$&') + "'";
// A plain YAML word such as "no" would turn into a boolean.
const plainYaml = /^(?!(?:y|n|yes|no|on|off|true|false|null)$)\p{L}[\p{L}\p{N} _-]*(?<! )$/iu;

// Possible spellings, the closest to the old one first. The result is always read back.
function spellings(value, format, old) {
  if (format === 'yaml') {
    return [...(old && !/^['"|>]/.test(old) && plainYaml.test(value) ? [value] : []),
      ...(old.startsWith("'") && !/[\r\n]/.test(value) ? ["'" + value.replaceAll("'", "''") + "'"] : []),
      // A block text ends with its line, a quoted one does not.
      doubled(value) + (/\n$/.test(old) ? '\n' : '')];
  }
  if (format === 'strings') return [encodeString(value)];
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
  if (format === 'strings') return encodeString(key) + ' = ' + encodeString(value) + ';';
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
  if (node?.type !== 'string' || node.value !== value) return false;
  const own = pointer(path), old = new Map(leaves(before)), now = new Map(leaves(after));
  old.delete(own);
  now.delete(own);
  // An object without keys disappears from this list when it gets its first one.
  for (let at = path.length - 1; at >= 0; at--) if (old.get(pointer(path.slice(0, at))) === 'object ') old.delete(pointer(path.slice(0, at)));
  return old.size === now.size && [...old].every(([key, text]) => now.get(key) === text);
}

/**
 * Return the target text with one message changed or added, keeping everything else.
 * Options are those of check(). Without a value the key is removed, in JSON and ARB only.
 */
export function write(source, target, options, path, value) {
  const format = options.targetFormat ?? options.format ?? 'json';
  if (['json', 'arb'].includes(format)) return edit(target, path, value);
  if (value === undefined) throw new ManualEdit('Remove this key by hand');
  if (format === 'xcstrings') {
    const { items } = readPair(source, target, options)[1];
    if (items.get(path[0])?.type === 'expression') throw new ManualEdit('Edit this value by hand');
    return writeStringCatalog(target, options.locale, path, value);
  }
  const [reference, before] = readPair(source, target, options);
  const attempts = [];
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
    for (const text of spellings(value, format, target.slice(start, end))) attempts.push(target.slice(0, start) + text + target.slice(end));
  } else {
    const keys = path.slice(depth);
    if (node.type !== 'object' || keys.some(key => typeof key !== 'string')) throw new ManualEdit('Add this value by hand');
    const eol = target.includes('\r\n') ? '\r\n' : '\n';
    const quote = format !== 'yaml' && target.split('"').length > target.split("'").length ? '"' : "'";
    const comma = ['yaml', 'xml', 'strings'].includes(format) ? '' : ',';
    // Keep the order of the source: go in front of the next key that both files have.
    const order = [...original?.items?.keys() ?? []];
    const last = [...node.items.keys()].at(-1), place = order.indexOf(keys[0]);
    // The source has no "few" or "many". They belong before "other".
    const after = place >= 0 ? order.slice(place + 1).find(key => node.items.has(key))
      : /^(?:zero|one|two|few|many)$/.test(keys[0]) && node.items.has('other') ? 'other' : undefined;
    const next = after ?? last;
    if (next !== undefined) {
      const { lead, at: start, span } = node.items.get(next), at = lead ?? start;
      const margin = target.slice(target.lastIndexOf('\n', at - 1) + 1, at);
      const own = !margin.trim();
      if (after === undefined && own && span && target[span[1] - 1] !== '\n') {
        // Behind the last line, whose comma may be missing. If that is not possible, go in front of it.
        const end = /\r?\n|$/.exec(target.slice(span[1])).index + span[1], rest = target.slice(span[1], end);
        attempts.push(target.slice(0, span[1]) + (/^\s*,/.test(rest) ? '' : comma) + rest + eol + margin + added(keys, value, format, margin, eol, quote, node.element) + comma + target.slice(end));
      }
      attempts.push(target.slice(0, at) + added(keys, value, format, own ? margin : '', eol, quote, node.element) + (own ? comma + eol + (format === 'strings' && /\n[ \t]*\r?\n$/.test(target.slice(0, at)) ? eol : '') + margin : format === 'xml' ? '' : format === 'strings' ? ' ' : ', ') + target.slice(at));
    } else if (node.inside !== undefined) {
      const margin = /^[ \t]*/.exec(target.slice(target.lastIndexOf('\n', node.inside - 1) + 1))[0];
      const rest = target.slice(node.inside);
      attempts.push(target.slice(0, node.inside) + eol + margin + (format === 'xml' ? '    ' : '  ') + added(keys, value, format, margin + (format === 'xml' ? '    ' : '  '), eol, quote, node.element) + comma +
        (/^[ \t]*\r?\n/.test(rest) ? '' : eol + margin) + rest);
    } else if (!before.items.size) attempts.push(target.replace(/^\{\s*\}\s*$/m, '').replace(/(?<=[^\n])$/, eol) + added(keys, value, format, '', eol, quote) + eol);
  }
  for (const text of attempts) {
    try { if (onlyChanged(before, readPair(source, text, options)[1], path, value)) return text; }
    catch (error) { if (!(error instanceof CatalogError)) throw error; }
  }
  throw new ManualEdit('Edit this value by hand');
}

/** Apply the suggestion of one finding. */
export function applySuggestion(source, target, options, issue) {
  const { text, count } = fixAll(source, target, options, issues => issues.filter(i => i.pointer === issue.pointer && i.code === issue.code));
  return count ? text : write(source, target, options, issue.path, issue.suggestion);
}
