import { parse, TYPE } from '@formatjs/icu-messageformat-parser';

// i18next writes "{{value, number}}", which is no ICU message.
const typedArgument = /(?<!\{)\{\s*[^,{}\s]+\s*,\s*(?:select|plural|selectordinal|date|time|number)\b/;
// The empty group "(?!)" never matches. It keeps the numbering equal to withNames.
const variable = /\{\{\s*(-\s*)?([\p{L}\p{N}_.-]+)(?:\s*,\s*([^{}]+?))?\s*\}\}|(?<!\{)([$]?)\{\s*([\p{L}\p{N}_.-]+)\s*\}(?!\})|%%|((?!))|%(?:(\d+)\$|\[(\d+)\])?([-+0#]*(?:,(?=\d*d(?!\p{L})))?\d*(?:\.\d+)?(?:[sdifouxX]|v(?!\p{L})))|\{(\d+)(?:,\s*-?\d+)?:[^{}]*\}|%\(([^()]+)\)([-+0#]*\d*(?:\.\d+)?[sdifouxXr])/gu;

// Unnumbered printf slots are order-sensitive. A translator may explicitly
// number and reorder them, e.g. "%s %d" becomes "%2$d %1$s".
// In YAML, "%name%" is a Symfony variable. Elsewhere "%sbold%s" is more likely.
const withNames = new RegExp(variable.source.replace('((?!))', String.raw`((?<!\p{N})%[\p{L}_](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_])%)(?!%)`), 'gu');

// Apple prints objects with "%@" and has sizes such as "%lld".
const apple = new RegExp(variable.source.replace(String.raw`(?:[sdifouxX]|v(?!\p{L}))`, '(?:(?:hh?|ll?|[qztjL])?[@diouxXfFeEgGaAcCsSp])'), 'gu');

// "%d %B %Y" is a date format. Its order and parts depend on the language.
const dateFormat = /%[-^0#]?[YyBbmHIMSpPAa](?!\p{L})/u;

export function simpleTokens(message, { choices = false, percentNames = false, objects = false } = {}) {
  const result = [];
  const laravel = message.includes('|') && (choices || /:count\b|[[\]]\d+,\s*(?:\d+|\*)[[\]]/.test(message));
  let slot = 0;
  for (const match of message.matchAll(objects ? apple : percentNames ? withNames : variable)) {
    const [raw, unescaped, name, format, prefix, single, named, dollar, bracket, spec, formatted, key, keySpec] = match;
    const position = dollar ?? bracket; // C writes %2$s, Go writes %[2]s
    if (raw === '%%') continue;
    // "K%C3%B6ln" is a part of an address.
    if (/^%[\dA-F]{2}/.test(raw) && /^(?:%[\dA-F]{2}){2}/.test(message.slice(match.index))) continue;
    // Laravel plural conditions, "{1} One day|[2,*] :count days", are not variables.
    if (laravel && /^\d+$/.test(single) && /(?:^|\|)\s*$/.test(message.slice(0, match.index))) continue;
    // Turkish writes the percent sign first: "%50si" is a number with a suffix, not "%50s".
    if (spec && /^%[1-9]/.test(raw) && !position && /^\p{L}/u.test(message.slice(match.index + raw.length))) continue;
    // Hungarian puts a hyphen behind it, "50%-os" and "{{percent}}%-ot", and others a suffix: "{count}%iga".
    if (spec && /^%-?\p{L}/u.test(raw) && (raw[1] === '-' ? /[\d}] ?$/ : /\}$/).test(message.slice(0, match.index)) && /^\p{L}/u.test(message.slice(match.index + raw.length))) continue;
    // "between ${ and }" explains the braces.
    if (single && prefix && /\s/.test(raw)) continue;
    let id;
    // Symfony writes "%name%".
    if (named) { result.push({ id: named, raw, offset: match.index }); continue; }
    // The format of "{0:N2}" may be localized; the slot number is the contract.
    if (formatted) id = '{' + formatted + '}';
    else if (key) id = '%(' + key + ')' + keySpec;
    else if (name) id = '{{' + (unescaped ? '- ' : '') + name + (format ? ', ' + format.trim() : '') + '}}';
    else if (single) id = prefix + '{' + single + '}';
    // The type has to match, the width and the number of digits do not.
    else if (objects) id = '%' + (position || ++slot) + '$' + spec.at(-1).replace('i', 'd');
    else id = '%' + (position || ++slot) + '$' + spec;
    result.push({ id, raw, offset: match.index });
  }
  return result;
}

// A locale may have different plural categories and repeat a variable in
// more branches. Compare the contract across all branches as a set.
function icuTokens(message) {
  const tokens = new Map(), printed = new Set();
  function visit(elements, number) {
    for (const node of elements) {
      if (node.type === TYPE.pound) printed.add(number);
      if (node.type === TYPE.literal || node.type === TYPE.pound) continue;
      const name = node.value;
      if (!node.options) printed.add(name);
      const kind = node.type === TYPE.plural ? node.pluralType : TYPE[node.type];
      const key = kind === 'argument' ? '{' + name + '}' : '{' + name + ', ' + kind + '}';
      tokens.set(key, { name, kind });
      if (!node.options) continue;
      if (node.offset) tokens.set(key + ' offset:' + node.offset, {});
      for (const [choice, body] of Object.entries(node.options)) {
        // "other" covers a number without its own "=1" branch.
        if (node.type === TYPE.select) tokens.set(key + ' ' + choice, {});
        visit(body.value, node.type === TYPE.plural ? name : number);
      }
    }
  }
  visit(parse(message, { ignoreTag: true, requiresOtherClause: true }));
  return [...tokens.keys()].sort().map(id => ({ id, raw: id, ...tokens.get(id), printed: printed.has(tokens.get(id).name) }));
}

// A variable may be printed again: "{count} comment | {count} comments" has three forms in Russian.
// Each "%s" has a number of its own, so a missing one still counts.
function subtract(a, b) {
  const known = new Set(b.map(({ id }) => id));
  return unique(a).filter(({ id }) => !known.has(id));
}

// Laravel replaces ":name" wherever it occurs, even next to a suffix or a
// Chinese character. ":Name" and ":NAME" print the same variable.
function colonTokens(message, names) {
  const result = [];
  for (const match of message.matchAll(/:([a-z_][a-z0-9_]*)/gi)) {
    const word = match[1].toLowerCase();
    const name = names?.find(n => word.startsWith(n));
    // "Note:text", "::" and "http:" are plain text unless the source has the name.
    if (!name && /[\p{L}\p{N}:/]$/u.test(message.slice(0, match.index))) continue;
    const id = name ?? word;
    result.push({ id: ':' + id, raw: match[0].slice(0, id.length + 1), offset: match.index });
  }
  return result;
}

function unique(tokens) {
  return [...new Map(tokens.map(token => [token.id, token])).values()];
}

export function usesIcu(source, target, syntax) {
  return syntax === 'icu' ||
    (syntax === 'auto' && (typedArgument.test(source) || (!source.includes('{{') && typedArgument.test(target))));
}

// The right name for each unknown variable: the only one missing, or the one that
// differs in case, "-" and "_" only, such as {filtertype} for {filterType}.
function partnersOf(missing, unexpected) {
  if (!missing.length || missing.length !== unexpected.length) return null;
  if (missing.length === 1) return missing;
  const key = token => token.raw.toLowerCase().replace(/[_-]/g, '');
  const names = new Map(missing.map(token => [key(token), token]));
  if (names.size < missing.length || new Set(unexpected.map(key)).size < missing.length) return null;
  const found = unexpected.map(token => names.get(key(token)));
  return found.every(Boolean) ? found : null;
}

// "%@ %d" for a source with "%d %@" prints the wrong values. With numbers, "%2$@ %1$d", any order works.
function numbered(source, target, text) {
  const plain = token => /^%(?!\d+\$)/.test(token.raw), type = token => token.id.replace(/^%\d+\$/, '');
  const slots = new Map(source.filter(plain).map((token, i) => [type(token), i + 1])), own = target.filter(plain);
  if (slots.size < 2 || slots.size !== source.filter(token => token.raw[0] === '%').length || own.length !== target.filter(token => token.raw[0] === '%').length ||
    own.length !== slots.size || new Set(own.map(type)).size !== own.length || !own.every(token => slots.has(type(token)))) return null;
  return [...own].sort((a, b) => b.offset - a.offset).reduce((result, token) =>
    result.slice(0, token.offset + 1) + slots.get(type(token)) + '$' + result.slice(token.offset + 1), text);
}

// Java writes "{0,number,integer}" and "{1,choice,0#none|1#one}". The number is the contract, the rest belongs to the language.
function javaTokens(text) {
  const found = [];
  const rest = text.replace(/\{\s*(\d+)\s*,(?:[^{}]|\{[^{}]*\})*\}/g, (raw, name, offset) => { found.push({ id: '{' + name + '}', raw, offset }); return ' '.repeat(raw.length); });
  return [...found, ...simpleTokens(rest)].sort((a, b) => a.offset - b.offset);
}

export function compareMessages(source, target, syntax, format = 'json') {
  const icu = usesIcu(source, target, format === 'properties' && syntax === 'auto' && !/,\s*(?:plural|select|selectordinal)\b/.test(source + target) ? 'simple' : syntax);
  const laravel = !icu && (format === 'php' || syntax === 'laravel');
  const dates = !icu && dateFormat.test(source);
  const names = laravel && colonTokens(source).map(t => t.id.slice(1)).sort((a, b) => b.length - a.length);
  // Symfony: "One item|%count% items". Languages have a different number of choices.
  const choices = ['yaml', 'xliff'].includes(format) && (source.includes('|') || target.includes('|'));
  // Symfony writes "%name%" in XLIFF files too.
  const percentNames = format === 'yaml' || (format === 'xliff' && /%[a-z_.]+%/i.test(source));
  const objects = ['strings', 'xcstrings'].includes(format) || (format === 'xliff' && /%(?:\d+\$)?(?:@|l)/.test(source));
  // Android has no "{{name}}". It is part of an explanation then, and can be translated.
  const plain = text => format === 'xml' ? text.replace(/\{\{[^{}]*\}\}/g, found => ' '.repeat(found.length)) : text;
  // Java and Apple may print "%1$s" twice.
  const read = (value, known) => objects ? unique(simpleTokens(value, { objects: true })) : format === 'properties' ? unique(javaTokens(value)) : ['xml', 'po', 'resx', 'xliff'].includes(format) && !choices && !percentNames ? unique(simpleTokens(plain(value))) : choices ? unique(simpleTokens(value, { choices, percentNames })) : laravel
    ? unique([...simpleTokens(value, { choices: true }), ...colonTokens(value, known)]) : (format === 'xliff' ? unique : list => list)(simpleTokens(value, { percentNames })).filter(token => !(dates && /^%(?:\d+\$|\p{L})/u.test(token.id)));
  const tokens = [];
  for (const [side, value] of [['source', source], ['target', target]]) {
    try {
      tokens.push(icu ? icuTokens(value) : read(value, side === 'target' ? names : undefined));
    } catch (error) {
      return { code: 'icu', side, detail: error.message };
    }
  }
  // "{n, plural, …}" already supplies n, so printing {n} beside it, or using # instead, is safe.
  const supplied = (token, side) => icu && token.kind === 'argument' && side.some(t => t.name === token.name);
  const prints = side => side.filter(t => ['plural', 'cardinal', 'ordinal', 'number', 'date', 'time'].includes(t.kind));
  // "{n, plural, one {Day} other {Days}}" may become one text if a printed number stays.
  const oneForm = t => icu && (t.kind === 'cardinal' || t.kind === 'ordinal') && (!t.printed || tokens[1].some(other => other.name === t.name));
  const missing = subtract(tokens[0], tokens[1]).filter(t => !supplied(t, prints(tokens[1])) && !oneForm(t));
  // Russian may need "{n, plural, …}" where English prints {n}.
  const newForms = t => (t.kind === 'cardinal' || t.kind === 'ordinal') && tokens[0].some(other => other.name === t.name && other.kind === 'argument');
  const unexpected = subtract(tokens[1], tokens[0]).filter(t => !supplied(t, tokens[0]) && !newForms(t));
  if (!missing.length && !unexpected.length) return null;
  const result = {
    code: 'placeholder', syntax: icu ? 'icu' : laravel ? 'laravel' : 'simple',
    missing: missing.map(t => t.raw), unexpected: unexpected.map(t => t.raw)
  };
  const proposal = ['strings', 'xcstrings', 'xml'].includes(format) && !icu && numbered(tokens[0], tokens[1], target);
  if (proposal && !subtract(tokens[0], read(proposal)).length && !subtract(read(proposal), tokens[0]).length) return { ...result, suggestion: proposal };
  const partners = icu ? null : partnersOf(missing, unexpected);
  if (partners) {
    result.missing = partners.map(t => t.raw);
    const proposed = unexpected.map(({ offset, raw }, i) => ({ offset, raw, right: partners[i].raw })).sort((a, b) => b.offset - a.offset)
      .reduce((text, { offset, raw, right }) => text.slice(0, offset) + right + text.slice(offset + raw.length), target);
    const changed = read(proposed, names || undefined);
    if (!subtract(tokens[0], changed).length && !subtract(changed, tokens[0]).length) {
      result.suggestion = proposed;
    }
  }
  return result;
}

/** The variables of a text by the names that the code hands over, as [{ name, raw }]. Printf slots have no names. */
export function variablesOf(text) {
  if (typedArgument.test(text)) {
    try { return [...new Map(icuTokens(text).filter(token => token.name).map(({ name }) => [String(name), { name: String(name), raw: '{' + name + '}' }])).values()]; }
    catch { return []; }
  }
  return simpleTokens(text).flatMap(({ id, raw }) => {
    const name = /^\{+(?:- )?([\p{L}\p{N}_-]+)/u.exec(id)?.[1];
    return name && !raw.startsWith('$') ? [{ name, raw }] : [];
  });
}
