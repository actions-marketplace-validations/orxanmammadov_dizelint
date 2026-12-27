import { readTexts } from './hardcoded.js';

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
  const template = vue ? [code.search(/<template(?=[\s>])/), code.lastIndexOf('</template>')] : blade || html || /\.svelte$/i.test(path) ? [0, code.length] : [-1, -1];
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

  function replace(text, entry) {
    const { from, end, as, name, place } = text, quoted = code[from - 1];
    if (as === 'android') return [from, end, '@string/' + entry.key];
    if (as === 'native') {
      const long = code[from - 2] === code[from - 1] && code[from - 3] === code[from - 1];
      if (long || !/^[A-Za-z_]\w*$/.test(entry.key) || !/\bR\.string\.\w/.test(code) || !/\.(?:kt|java)$/.test(path)) return null;
      if (views.test(place)) return [from - 1, end + 1, 'R.string.' + entry.key];
      return composables.test(place) && !/\.\s*(?:text|contentDescription)\s*=\s*"$/.test(code.slice(Math.max(0, from - 60), from)) && /\bstringResource\(\s*(?:id\s*=\s*)?R\.string\.\w/.test(code) && /^import .*\.stringResource$/m.test(code) ? [from - 1, end + 1, 'stringResource(R.string.' + entry.key + ')'] : null;
    }
    if (/\.astro$/i.test(path)) return null;
    const inside = inTemplate(from), markup = inside && !/\.svelte$/i.test(path);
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
    if (change) changes.push({ entry, change, text: text.text }); else left.push(entry);
  }
  let result = code;
  for (const { change: [from, end, value] } of [...changes].sort((a, b) => b.change[0] - a.change[0])) result = result.slice(0, from) + value + result.slice(end);
  // Read the new file again. Exactly the replaced texts have to be gone.
  const gone = texts.filter(({ from }) => !changes.some(({ entry }) => entry.from === from)).map(({ text }) => text);
  if (changes.length && JSON.stringify(readTexts(path, result).map(({ text }) => text)) !== JSON.stringify(gone)) return { text: code, done: [], left: wanted };
  return { text: result, done: changes.map(({ entry }) => entry), left };
}
