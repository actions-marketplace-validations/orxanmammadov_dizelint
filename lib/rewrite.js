import { readTexts } from './hardcoded.js';
import { skeleton } from './native.js';

// Replaces a text in the code with a call for its key. The call is copied from the same file,
// so a file that does not translate anything yet needs a person.
const call = /(?<![\w$.])((?:[\w$]+\??\.)*[\w$]+)\(\s*(['"`])((?:(?!\2)[^\\$\n])+)\2\s*(?=[,)])/g;
const translators = /^(?:\$?tc?|\$?translate|\$?_|__|trans|getMessage|getString)$/;
const pipe = /(['"])((?:(?!\1)[^\\\n])+)\1\s*\|\s*(translate|transloco)\b/g;
const views = /^(?:setText|setTitle|setMessage|setHint|setPositiveButton|setNegativeButton|setNeutralButton|makeText|make)\(\)$/;
const composables = /^(?:Text|text|contentDescription)(?:\(\))?$/;
const nameOf = path => path.split('/').at(-1).replace(/\.\w+$/, '');
const root = callee => callee.split(/\??\./)[0];
const quoteName = text => text.replace(/[$]/g, '\\$&');

/** The ways to write a key: "save", "common.save" or "common:save", if it is in the file "common". */
const forms = ({ key, source }) => [key, nameOf(source) + '.' + key, nameOf(source) + ':' + key];

// Statements at the start of a line. A name from one of them is not known in the next one.
function statement(code, at) {
  const starts = /^(?=[A-Za-z@])/gm;
  let from = 0, end = code.length;
  for (let match; (match = starts.exec(code)); starts.lastIndex++) {
    if (match.index <= at) from = match.index;
    else { end = match.index; break; }
  }
  return [from, end];
}

// Is this function known at this place?
function reaches(code, callee, at, places) {
  const name = quoteName(root(callee)), indent = index => /^[ \t]*/.exec(code.slice(code.lastIndexOf('\n', index - 1) + 1))[0].replace(/\t/g, '    ').length;
  if (new RegExp('^import\\b[^;\'"]*(?<![\\w$])' + name + '(?![\\w$])[^;\'"]*\\bfrom\\b', 'm').test(code)) return true;
  const [from, end] = statement(code, at);
  // "const { t } = useTranslation()", further out and before this place.
  for (const { index } of code.matchAll(new RegExp('^[ \\t]*(?:export\\s+)?(?:const|let|var)\\s+(?:\\{[^}=]*(?<![\\w$])' + name + '(?![\\w$])[^}=]*\\}|\\[?\\s*' + name + '\\s*\\]?)\\s*(?::[^=\\n]+)?=', 'gm')))
    if (index < at && ((index >= from && indent(index + 1) <= indent(at)) || indent(index + 1) === 0)) return true;
  // this.t(…) works in the whole class.
  return root(callee) === 'this' && places.some(place => place >= from && place < end);
}

// The brackets that are open at this place, from the inside out.
function enclosing(plain, at) {
  const open = [], close = { ')': '(', ']': '[', '}': '{' }, closed = [];
  for (let i = at - 1; i >= 0; i--) {
    const char = plain[i];
    if (close[char]) closed.push(close[char]);
    else if (char === '(' || char === '[' || char === '{') { if (closed.at(-1) === char) closed.pop(); else open.push(i); }
  }
  return open;
}

/** The ways in which a Dart file asks for a text: [{ before, after }], the most frequent first. */
function dartCalls(code, plain, keys) {
  const found = new Map();
  const note = (id, known, way) => { const own = found.get(id) ?? { ...way, hits: 0, total: 0 }; own.total++; if (known) own.hits++; found.set(id, own); };
  for (const match of plain.matchAll(/(?<![\w$.])((?:\w*(?:Localizations?|L10n)|S)\.of\(context\)[!?]?|(?:S|L10n)\.current|\w*Translations\.instance|context\.(?:l10n|loc|localizations|strings|t|tr)|l10n|loc|localizations|strings|t)\.([a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*)/g)) {
    // context.t.save.toUpperCase() asks for "save".
    const parts = match[2].split('.');
    note(match[1], parts.some((_, i) => keys.has(parts.slice(0, i + 1).join('.'))), { before: match[1] + '.', after: '' });
  }
  for (const match of code.matchAll(/(['"])([\w.-]+)\1\.tr\(\)/g)) note('.tr()', keys.has(match[2]), { before: "'", after: "'.tr()" });
  return [...found.values()].filter(({ hits, total }) => hits && hits >= total * 0.8).sort((a, b) => b.hits - a.hits);
}

/** The changes that put a call into Dart code. A constant cannot hold one, so "const" goes too. Null if this place has no context. */
function inDart(code, plain, { from, end }, key, ways) {
  if (code[from - 2] === code[from - 1] || /^\s*['"]/.test(code.slice(end + 1, end + 80)) || !/^[a-zA-Z_][\w.]*$/.test(key)) return null;
  const open = enclosing(plain, from - 1), changes = [];
  let last = from - 1, context = false, inside = false;
  for (const [i, place] of open.entries()) {
    const start = (open[i + 1] ?? -1) + 1, before = plain.slice(start, place), char = plain[place];
    const body = char === '{' && /(?:\)|\basync\*?|\belse|\btry|\bfinally|\bdo)\s*$/.test(before);
    if (char === '{' && /\b(?:class|mixin|enum|extension)\b[^;{}]*$/.test(before)) {
      const own = plain.slice(place + 1, last), arrow = /=>[^;{}]*$/.test(own);
      if (arrow && /\bcontext\b[^()]*\)\s*=>[^;{}]*$/.test(own)) context = true;
      if (/\benum\b[^;{}]*$/.test(before) && !inside) return null;
      if ((inside || arrow) && /\bextends\s+\w*State\b[^{}]*$/.test(before)) context = true;
      if (!inside && !arrow) return null;
      break;
    }
    if (/\(\s*(?:[^()]*[\s,])?context\b[^()]*\)\s*(?:async\*?\s*)?$/.test(before) && char === '{') context = true;
    if (/\(\s*(?:[^()]*[\s,])?context\b[^()]*\)\s*=>[^,;{}]*$/.test(plain.slice(place + 1, last)) || /\(\s*(?:[^()]*[\s,])?context\b[^()]*\)\s*=>[^,;{}]*$/.test(before)) context = true;
    if (body) inside = true;
    if (!inside) {
      const match = /\bconst\s+(?:[A-Za-z_][\w.]*)?\s*(?:<[^()[\]{}]*>)?\s*$/.exec(before);
      if (match) changes.push([start + match.index, start + match.index + /^const\s+/.exec(match[0])[0].length, '']);
      // const title = Text('Save');
      if (/(?:^|[;{}\n])\s*(?:static\s+)?const\s+[^;{}()]*=[^;{}]*$/.test(before.slice(before.lastIndexOf(';') + 1))) return null;
    }
    last = place;
  }
  const way = ways.find(({ before }) => {
    if (/\bcontext\b/.test(before)) return context;
    if (/^(?:l10n|loc|localizations|strings|t)\.$/.test(before)) {
      const name = before.slice(0, -1);
      return (name === 't' && /^import .*(?:strings|translations)\.g\.dart/m.test(code)) ||
        [...plain.matchAll(new RegExp('\\b(?:final|var)\\s+(?:\\w+\\s+)?' + name + '\\s*=', 'g'))].some(({ index }) => index < from && open.includes(enclosing(plain, index)[0]));
    }
    return true;
  });
  return way ? [[from - 1, end + 1, way.before + key + way.after], ...changes] : null;
}

/**
 * Write calls for the texts of a file. "wanted" is a list of { from, key, source }, and "entries" are all { key, source } of the catalogs.
 * Returns { text, done, left }, where "left" are the places that need a hand.
 */
export function rewrite(path, code, wanted, entries) {
  // A project can have several files with the same key, so count the calls for each of them: name → ["form source"].
  const all = new Map(), kind = (form, source) => form + '\0' + source;
  for (const entry of entries) forms(entry).forEach((name, form) => all.set(name, (all.get(name) ?? new Set()).add(kind(form, entry.source))));
  // Which way of writing keys fits nearly all of these? The best ones, if there are several.
  const styles = names => {
    const count = new Map();
    for (const name of names) for (const one of all.get(name) ?? []) count.set(one, (count.get(one) ?? 0) + 1);
    const best = Math.max(0, ...count.values());
    return best && best >= names.length * 0.8 ? [...count].filter(([, n]) => n === best).map(([one]) => one) : [];
  };
  // The key as this place writes it. Every way that fits has to have it.
  const written = (entry, styles) => {
    const names = new Set(styles.filter(one => one.endsWith('\0' + entry.source)).map(one => forms(entry)[+one[0]]));
    const [name] = names;
    return names.size === 1 && styles.every(one => all.get(name).has(one)) ? name : undefined;
  };
  const texts = readTexts(path, code), blade = /\.blade\.php$/i.test(path), vue = /\.vue$/i.test(path), html = /\.html?$/i.test(path);
  const template = vue ? [code.search(/<template(?=[\s>])/), code.lastIndexOf('</template>')] : blade || html || /\.(?:svelte|astro)$/i.test(path) ? [0, code.length] : [-1, -1];
  const inTemplate = at => at >= template[0] && at < template[1];
  const hidden = [...code.matchAll(/<!--[\s\S]*?-->|\{\{--[\s\S]*?--\}\}|\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/[^\n]*/g)].map(match => [match.index, match.index + match[0].length]);
  const visible = match => !hidden.some(([from, end]) => match.index >= from && match.index < end);

  // Which function does this file call with keys that exist, and how does it write them?
  const known = new Map();
  for (const match of code.matchAll(call)) {
    const callee = match[1];
    if (!translators.test(callee.split('.').at(-1)) || (callee.endsWith('getString')) || !visible(match)) continue;
    const id = callee + '\0' + (vue && inTemplate(match.index)), own = known.get(id) ?? { callee, inside: vue && inTemplate(match.index), names: [], places: [] };
    own.names.push(match[3]); own.places.push(match.index);
    known.set(id, own);
  }
  const callers = [...known.values()].map(own => ({ ...own, styles: styles(own.names) })).filter(own => own.styles.length).sort((a, b) => b.names.length - a.names.length);
  const pipes = html ? [...code.matchAll(pipe)].filter(visible) : [], filter = styles(pipes.map(match => match[2]));
  // t('title') after useTranslations('cart') is another key.
  const scoped = /useTranslations?\(\s*['"][\w.-]+['"]|getTranslations\(\s*['"]|keyPrefix/.test(code);

  const plain = /\.dart$/i.test(path) ? skeleton(path, code) : '', names = new Set(entries.map(({ key }) => key));
  const dart = plain ? dartCalls(code, plain, names) : [];
  // Swift: the keys of the table that is read without a name.
  const table = /(?:^|\/)Localizable\.(?:strings|stringsdict|xcstrings)$/i, own = new Set(entries.filter(({ source }) => table.test(source)).map(({ key }) => key)), swift = /\.swift$/i.test(path);
  const looksUp = swift && texts.some(text => text.own && own.has(text.text) && /^\S*[._-]\S*$/.test(text.text));
  const asks = swift ? [...code.matchAll(/(String\(localized:\s*)"([^"\\]+)"\s*\)|(NSLocalizedString\(\s*)"([^"\\]+)"\s*,\s*comment:\s*"[^"]*"\s*\)/g)].find(match => own.has(match[2] ?? match[4])) : undefined;

  function replace(text, entry) {
    const { from, end, as, name, place } = text, quoted = code[from - 1];
    if (plain) return inDart(code, plain, text, entry.key, dart);
    if (swift) {
      if (!table.test(entry.source) || /["\\\n%]/.test(entry.key) || (code[from - 2] === '"' && code[from - 3] === '"')) return null;
      if (text.own) return looksUp ? [from, end, entry.key] : null;
      return asks ? [from - 1, end + 1, asks[1] ? asks[1] + '"' + entry.key + '")' : asks[3] + '"' + entry.key + '", comment: "")'] : null;
    }
    if (as === 'android') return [from, end, '@string/' + entry.key];
    if (as === 'native') {
      const long = code[from - 2] === code[from - 1] && code[from - 3] === code[from - 1];
      if (long || !/^[A-Za-z_]\w*$/.test(entry.key) || !/\bR\.string\.\w/.test(code) || !/\.(?:kt|java)$/.test(path)) return null;
      if (views.test(place)) return [from - 1, end + 1, 'R.string.' + entry.key];
      return composables.test(place) && !/\.\s*(?:text|contentDescription)\s*=\s*"$/.test(code.slice(Math.max(0, from - 60), from)) && /\bstringResource\(\s*(?:id\s*=\s*)?R\.string\.\w/.test(code) && /^import .*\.stringResource$/m.test(code) ? [from - 1, end + 1, 'stringResource(R.string.' + entry.key + ')'] : null;
    }
    const inside = inTemplate(from), markup = inside && !/\.(?:svelte|astro)$/i.test(path);
    // The nearest quotes that do not end the ones around.
    const quote = as === 'string' ? (code[from - 1] === '`' ? "'" : code[from - 1]) : "'";
    let ask;
    if (filter.length) {
      const key = written(entry, filter);
      if (!key || as === 'string' || /['"\\{}]/.test(key)) return null;
      ask = quote + key + quote + ' | ' + pipes[0][3];
    } else {
      if (scoped) return null;
      const own = callers.find(({ callee, inside: at, places }) => (vue ? at === inside : true) && (inside || callee === '__' || /^\$/.test(callee) || reaches(code, callee, from, places)));
      const key = own && written(entry, own.styles);
      if (!key || /[\\\n{}<>]/.test(key) || key.includes(quote) || (as === 'attribute' && key.includes('"'))) return null;
      ask = own.callee + '(' + quote + key + quote + ')';
    }
    if (as === 'string') return [from - 1, end + 1, ask];
    if (as === 'text') return [from, end, markup ? '{{ ' + ask + ' }}' : '{' + ask + '}'];
    // title="Save"
    const start = code.slice(name, from);
    if (!/^[\w-]+\s*=\s*["']\s*$/.test(start) || code[end] !== quoted) return null;
    const own = /^[\w-]+/.exec(start)[0];
    if (blade) return quoted === '"' ? [from, end, '{{ ' + ask + ' }}'] : null;
    if (html) return [name, end + 1, '[' + (own.startsWith('aria-') ? 'attr.' : '') + own + ']="' + ask + '"'];
    if (markup) return [name, end + 1, ':' + own + '="' + ask + '"'];
    return [name, end + 1, own + '={' + ask + '}'];
  }

  const changes = [], left = [];
  for (const entry of wanted) {
    const text = texts.find(({ from }) => from === entry.from), change = text && replace(text, entry);
    if (change) changes.push({ entry, edits: Array.isArray(change[0]) ? change : [change], text }); else left.push(entry);
  }
  let result = code;
  // Two texts can share a "const".
  const edits = [...new Map(changes.flatMap(({ edits }) => edits).map(edit => [edit[0], edit])).values()].sort((a, b) => b[0] - a[0]);
  for (const [from, end, value] of edits) result = result.slice(0, from) + value + result.slice(end);
  // Read the new file again. Exactly the replaced texts have to be gone. SwiftUI has the key in the same place.
  const gone = texts.flatMap(text => { const change = changes.find(({ entry }) => entry.from === text.from); return !change ? [text.text] : text.own ? [change.entry.key] : []; });
  if (changes.length && JSON.stringify(readTexts(path, result).map(({ text }) => text)) !== JSON.stringify(gone)) return { text: code, done: [], left: wanted };
  return { text: result, done: changes.map(({ entry }) => entry), left };
}

/**
 * Correct all files. "texts" and "catalog" come from readHardcoded(), "translations" are [source, language, tree], and read(file) gives a text.
 * Returns [{ file, before, text, done }] for the files that change.
 */
export function correct(texts, catalog, translations, read) {
  const entries = catalog.map(([key,, source]) => ({ key, source })), id = ({ key, source }) => source + '\0' + key;
  // Several keys can have the same text. Any of them is fine if they are the same in all languages.
  const translated = new Map(), several = new Set(texts.flatMap(({ entries }) => entries?.length > 1 ? entries.map(id) : []));
  if (several.size) for (const [source, label, tree] of translations) (function walk(node, path) {
    if (node.items?.size) for (const [key, child] of node.items) walk(child, [...path, key]);
    else { const own = id({ key: path.join('.'), source }); if (several.has(own) && node.value) translated.set(own, { ...translated.get(own), [label]: node.value }); }
  })(tree, []);
  const same = entry => JSON.stringify(Object.entries(translated.get(id(entry)) ?? {}).sort());
  const common = ({ key }) => /^(?:common|general|global|action|button|app|ui)s?\b/i.test(key) ? 0 : 1;
  const choose = list => list?.length && (list.length === 1 || new Set(list.map(same)).size === 1) ? [...list].sort((a, b) => common(a) - common(b) || a.key.length - b.key.length)[0] : undefined;
  // A call for a text with a value needs that value too, and only a person knows its name.
  const byFile = new Map();
  for (const text of texts) if (!text.filled && choose(text.entries)) byFile.set(text.file, [...byFile.get(text.file) ?? [], text]);
  return [...byFile].flatMap(([file, list]) => {
    const before = read(file), { text, done } = rewrite(file, before, list.map(text => ({ text, from: text.from, ...choose(text.entries) })), entries);
    return done.length ? [{ file, before, text, done }] : [];
  });
}
