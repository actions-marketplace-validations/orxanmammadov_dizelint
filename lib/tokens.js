import { parse, TYPE } from '@formatjs/icu-messageformat-parser';

const typedArgument = /\{\s*[^,{}\s]+\s*,\s*(?:select|plural|selectordinal|date|time|number)\b/;
const variable = /\{\{\s*(-\s*)?([\p{L}\p{N}_.-]+)(?:\s*,\s*([^{}]+?))?\s*\}\}|(?<!\{)([$]?)\{\s*([\p{L}\p{N}_.-]+)\s*\}(?!\})|%%|%(?:(\d+)\$)?([-+0#]*\d*(?:\.\d+)?[sdifouxX])|\{(\d+)(?:,\s*-?\d+)?:[^{}]*\}|%\(([^()]+)\)([-+0#]*\d*(?:\.\d+)?[sdifouxXr])/gu;

// Unnumbered printf slots are order-sensitive. A translator may explicitly
// number and reorder them, e.g. "%s %d" becomes "%2$d %1$s".
export function simpleTokens(message) {
  const result = [];
  let slot = 0;
  for (const match of message.matchAll(variable)) {
    const [raw, unescaped, name, format, prefix, single, position, spec, formatted, key, keySpec] = match;
    if (raw === '%%') continue;
    // Turkish writes the percent sign first: "%50si" is a number with a suffix, not "%50s".
    if (spec && /^%[1-9]/.test(raw) && !position && /^\p{L}/u.test(message.slice(match.index + raw.length))) continue;
    let id;
    // The format of "{0:N2}" may be localized; the slot number is the contract.
    if (formatted) id = '{' + formatted + '}';
    else if (key) id = '%(' + key + ')' + keySpec;
    else if (name) id = '{{' + (unescaped ? '- ' : '') + name + (format ? ', ' + format.trim() : '') + '}}';
    else if (single) id = prefix + '{' + single + '}';
    else id = '%' + (position || ++slot) + '$' + spec;
    result.push({ id, raw, offset: match.index });
  }
  return result;
}

// A locale may have different plural categories and repeat a variable in
// more branches. Compare the contract across all branches as a set.
function icuTokens(message) {
  const tokens = new Set();
  function visit(elements) {
    for (const node of elements) {
      if (node.type === TYPE.literal || node.type === TYPE.pound) continue;
      const name = node.value;
      const kind = node.type === TYPE.plural ? node.pluralType : TYPE[node.type];
      const key = kind === 'argument' ? '{' + name + '}' : '{' + name + ', ' + kind + '}';
      tokens.add(key);
      if (!node.options) continue;
      if (node.offset) tokens.add(key + ' offset:' + node.offset);
      for (const [choice, body] of Object.entries(node.options)) {
        if (node.type === TYPE.select || choice.startsWith('=')) tokens.add(key + ' ' + choice);
        visit(body.value);
      }
    }
  }
  visit(parse(message, { ignoreTag: true, requiresOtherClause: true }));
  return [...tokens].sort().map(id => ({ id, raw: id }));
}

function subtract(a, b) {
  const counts = new Map();
  for (const { id } of b) counts.set(id, (counts.get(id) ?? 0) + 1);
  return a.filter(({ id }) => {
    if (!counts.get(id)) return true;
    counts.set(id, counts.get(id) - 1);
    return false;
  });
}

export function compareMessages(source, target, syntax) {
  const icu = syntax === 'icu' ||
    (syntax === 'auto' && (typedArgument.test(source) || typedArgument.test(target)));
  const tokens = [];
  for (const [side, value] of [['source', source], ['target', target]]) {
    try {
      tokens.push(icu ? icuTokens(value) : simpleTokens(value));
    } catch (error) {
      return { code: 'icu', side, detail: error.message };
    }
  }
  const missing = subtract(tokens[0], tokens[1]);
  const unexpected = subtract(tokens[1], tokens[0]);
  if (!missing.length && !unexpected.length) return null;
  const result = {
    code: 'placeholder', syntax: icu ? 'icu' : 'simple',
    missing: missing.map(t => t.raw), unexpected: unexpected.map(t => t.raw)
  };
  if (!icu && missing.length === 1 && unexpected.length === 1) {
    const { offset, raw } = unexpected[0];
    const proposed = target.slice(0, offset) + missing[0].raw + target.slice(offset + raw.length);
    const changed = simpleTokens(proposed);
    if (!subtract(tokens[0], changed).length && !subtract(changed, tokens[0]).length) {
      result.suggestion = proposed;
    }
  }
  return result;
}
