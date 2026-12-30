import { shownTexts, unfilled } from './given.js';
import { formatOf, localeOf, pointer, readPair } from './check.js';

// Looks for translation keys in the code of a project. Code can build a key from parts,
// so a key counts as used as soon as something in the code could mean it.
const code = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|php|rb|ruby|rake|jbuilder|builder|erb|haml|slim|py|java|kts?|swift|mm?|dart|cs|vb|fs|cshtml|vbhtml|aspx|ascx|razor|go|rs|twig|hbs|ejs|pug|liquid|mdx|xml|xib|storyboard|plist|phtml|tpl|jspx?|tag|ftl|scala|exs?|heex|eex|lua|c|cc|cpp|hpp?|qml|coffee|a?xaml|fxml|xhtml|gsp|vm|j2|jinja2?|njk|marko|graphqls?|md)$/i;
const data = /\.(?:sql|csv|tsv|json|ya?ml|toml)$/i;
const generated = /\.min\.js$|\.d\.ts$/i;
const tests = /(?:^|\/)(?:tests?|__tests?__|__mocks__|specs?|stories|e2e|fixtures)\/|(?:^|[/._-])(?:test|spec|story|stories)\.\w+$/i;
const token = /[\p{L}\p{N}_$][\p{L}\p{N}_$.:/-]*/gu;
const literal = /'((?:\\.|[^'\\\n]){2,200})'|"((?:\\.|[^"\\\n]){2,200})"|`((?:\\.|[^`\\]){2,200})`/g;
const inserted = /\$\{[^}]*\}|#\{[^}]*\}|\{\$[^}]*\}|\$\w+(?:->\w+)*|\\\([^)]*\)|%[sd@]|\{\w*\}/g;
const calls = /(?:(?<![\w$])(?:\$?tc?|trans|trans_choice|__|translate|@lang)\(\s*|\bi18nKey=\{?\s*|\bkeypath=|<FormattedMessage\s+id=\{?|\bformatMessage\(\s*\{\s*id:\s*)(['"`])([\w-]+(?:[.:/][\w-]+)+)\1(?!\s*[+.])/g;
const asks = /(?<![\w$])(?:\$?tc?|trans|trans_choice|__|translate|@lang)\(\s*$/;
// With a default text the user sees that, in one language.
const standard = /^\s*,\s*(?:['"`]|(?:\{[^}]*?)?\bdefault(?:Value)?:)/;
const plural = /[_.](?:zero|one|two|few|many|other|plural|\d+)$/;
// Frameworks read these keys themselves.
const rails = /^(?:active(?:record|model)|errors|helpers|date|time|datetime|number|support|devise|doorkeeper|simple_form|will_paginate|i18n|views\.pagination)\./;
const laravel = /(?:^|\/)(?:validation|auth|passwords|pagination)\.php$/;
// Libraries read these names from the resources of an Android app.
const libraries = /^(?:google|gcm|firebase|facebook|fb|com|abc|exo|mtrl|androidx|library)_|^(?:project_id|default_web_client_id)$/;
const system = /(?:^|\/)(?:InfoPlist|AppShortcuts|Intents)\.(?:strings|stringsdict|xcstrings)$/;

const dotted = text => text.replace(/[:/]+/g, '.');
// A sentence in JSX can be broken into lines and has entities.
const entities = { apos: "'", '#39': "'", quot: '"', amp: '&', nbsp: ' ', lt: '<', gt: '>' };
const fold = text => text.replace(/&(apos|#39|quot|amp|nbsp|lt|gt);/g, (_, name) => entities[name]).replace(/\{\s*(['"])\s*\1\s*\}/g, ' ').replace(/\s+/g, ' ');
const quote = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameOf = path => path.split('/').at(-1).replace(/\.\w+$/, '');
const skipped = /^(?:\.(?:git|svn|hg|next|nuxt|output|cache|venv|gradle|idea|vs|svelte-kit|turbo|dart_tool|expo|yarn|pnpm-store|angular|parcel-cache)|node_modules|bower_components|dist|coverage|Pods)$/;

/** Is this folder left out, because it holds packages or built files? */
export const isSkipped = name => skipped.test(name);
/** Can this file hold keys? Larger files are bundles. Data such as SQL and CSV can name keys too. */
export const isCode = (path, size = 0) => (code.test(path) || data.test(path)) && !generated.test(path) && size <= 1_000_000;

export const isTest = path => tests.test(path);

// "%1$lld of %@" and "\(count) of \(name)" are the same text.
const HOLE = '\u0001';
export const withoutValues = text => text.replace(/%%|%(?:\d+\$)?[-+0#]*\d*(?:\.\d+)?(?:hh?|ll?|[qztjL])?[@a-zA-Z]/g, found => found === '%%' ? '%' : HOLE);
const escapes = { n: '\n', t: '\t', r: '\r', 0: '\0' };

/** The texts in Swift code, with values left out as in withoutValues(). Values can hold texts too. */
export function swiftTexts(code) {
  const found = [];
  // Read a text from behind its quotes. Returns the place behind it.
  function read(at, triple, depth) {
    let text = '';
    while (at < code.length) {
      const char = code[at];
      if (triple ? code.startsWith('"""', at) : char === '"') { found.push(triple ? text.replace(/^[^\S\n]*\n/, '').replace(/\n[^\S\n]*$/, '').replace(/^[^\S\n]+/gm, '') : text); return at + (triple ? 3 : 1); }
      if (char === '\n' && !triple) return at;
      if (char !== '\\') { text += char; at++; continue; }
      const next = code[at + 1];
      if (next === '(') {
        text += HOLE;
        at = skip(at + 2, depth + 1);
      } else if (next === 'u') {
        const [all, hex] = /^\\u\{([0-9a-f]{1,6})\}/i.exec(code.slice(at, at + 11)) ?? ['\\u'];
        if (hex && parseInt(hex, 16) <= 0x10ffff) text += String.fromCodePoint(parseInt(hex, 16));
        at += all.length;
      } else if (next === '\n') at += 2;
      else { text += escapes[next] ?? next ?? ''; at += 2; }
    }
    return at;
  }
  // Read a value up to its closing bracket.
  function skip(at, depth) {
    for (let open = 1; at < code.length;) {
      const char = code[at];
      if (char === '"' && depth < 20) at = opened(at, depth);
      else {
        at++;
        if (char === '(') open++;
        else if (char === ')' && !--open) return at;
      }
    }
    return at;
  }
  const opened = (at, depth) => code.startsWith('"""', at) ? read(at + 3, true, depth) : read(at + 1, false, depth);
  for (let at = code.indexOf('"'); at >= 0; at = code.indexOf('"', at)) at = opened(at, 0);
  return found;
}

// t(error.code): the text depends on a value, which can come from a server.
const variable = /(?<![\w$])(function\s+|def\s+|fun\s+|func\s+)?((?:\$?tc?|trans|trans_choice|__|translate|@lang|getIdentifier|LocalizedStringKey|NSLocalizedString|formatMessage)\(\s*(?:\{\s*id:\s*)?|\bi18nKey=\{\s*|<FormattedMessage\s+id=\{\s*|\bString\(\s*localized:\s*(?=\w))(?=[\w$@(!])/g;
/** The places in a code file that ask for a text by a value. Returns [{ index, text }]. */
export function variablePlaces(code) {
  const found = [];
  for (const match of code.matchAll(variable)) {
    if (match[1]) continue;
    const from = match.index + match[0].length, part = code.slice(from, from + 300);
    let end = 0;
    for (let open = 0; end < part.length; end++) {
      const char = part[end];
      if ('([{'.includes(char)) open++;
      else if (')]}'.includes(char) && --open < 0) break;
      else if (char === ',' && !open) break;
    }
    const value = part.slice(0, end).trim();
    // A name with a type is the function itself, and written texts are known.
    if (!value || /['"`]/.test(value) || /^\w+\??\s*:/.test(value) || /^[\d.]+$/.test(value) || (part[end] === ')' && /^\s*(?:\{|=>|:\s*\w+[^;\n]*\{)/.test(code.slice(from + end + 1, from + end + 60)))) continue;
    // Canvas and CSS have a translate(x, y) too.
    if (match[2].startsWith('translate') && (part[end] === ',' || !/^[A-Za-z_$][\w$.?![\]()]*$/.test(value))) continue;
    if (!/^R\.|^\w+\.string\./.test(value)) found.push({ index: match.index, text: (match[0] + value).replace(/\s+/g, ' ') });
  }
  return found;
}

/** Patterns such as "errors.*" for keys that come from elsewhere. "*" stands for any text. */
export function keeping(patterns = []) {
  const regexes = patterns.map(text => new RegExp('^' + text.split('*').map(quote).join('.*') + '$', 'su'));
  return path => regexes.some(regex => regex.test(path.join('.')));
}

/** Index code: a Map of path to text. "catalogs" are texts of the source language, which can refer to other texts. */
export function findUses(files, catalogs = [], keep) {
  const index = indexCode(keep);
  for (const [path, text] of files) index.add(path, text);
  return index.finish(catalogs);
}

/** The same in steps: add(path, text) for each file, then finish(catalogs). "listed" is a file that only holds keys. */
export function indexCode(keep = () => false) {
  const files = new Map(), folded = new Map(), spoken = new Map(), swift = new Map();
  const words = new Map(), quoted = new Set(), endings = new Map(), patterns = new Map(), called = new Map(), asked = new Map();
  const shown = [], places = [], wholes = new Map(), direct = new Map();
  let contexts = false, defaults = false, translates = false;
  const note = (map, key, path) => { if (!map.has(key)) map.set(key, path); };
  function pattern(parts, path, sure) {
    // Rails: t('.states.' + name) starts with the name of the view.
    const text = parts.map((part, i) => dotted(!i && /^\.\w/.test(part) ? part.slice(1) : part));
    if (!sure && (parts.some(part => /[^\p{L}\p{N}_.:/-]/u.test(part)) || !/[._]/.test(text.join('')) && parts[0].length < 4)) return;
    if ((text.join('').match(/\p{L}/gu) ?? []).length < 3) return;
    note(patterns, '(?:^|\\.)' + text.map(quote).join('.+') + '$', path);
  }
  function add(path, text, listed = false) {
    // Reports of this tool name every key.
    if (/"pointer"\s*:/.test(text) && /"checked"\s*:/.test(text)) return;
    // Laravel: a language that is left out, such as "en-x-pirate", names every key.
    if (/(?:^|\/)lang\/[^/]+\/.+\.php$/.test(path) && /^\s*return\s*\[/m.test(text)) return;
    files.set(path, text);
    const plain = data.test(path) && !listed, markup = /\.html?$/i.test(path);
    contexts ||= /[{,]\s*context\s*[:,}]/.test(text);
    for (const { 0: found, index } of text.matchAll(token)) {
      const word = dotted(found.replace(/[.:/-]+$/, '')), before = text[index - 1] ?? '', parts = word.split('.');
      // slang: t.news.changes can be a whole group.
      if (path.endsWith('.dart') && parts[0] === 't') note(wholes, parts.slice(1).join('.'), path);
      const literal = listed || /['"`]/.test(before);
      // Every data file has words such as "title".
      if (plain && /^\p{L}+$/u.test(word)) continue;
      if (literal) quoted.add(word);
      if (literal && asks.test(text.slice(Math.max(0, index - 30), index - 1))) note(asked, word, path);
      if (before === '.' && /['"`]/.test(text[index - 2] ?? '')) note(endings, '.' + word, path);
      // A plain word is a variable or prose.
      if (parts.length === 1 && !literal && !/[./:@]/.test(before) && !(before === '%' && path.endsWith('.fxml')) && !(markup && text.startsWith('${', index - 2))) continue;
      const first = Math.max(0, parts.length - 10);
      for (let from = first; from < parts.length; from++) for (let to = from + 1; to <= parts.length; to++) note(words, parts.slice(from, to).join('.'), path);
    }
    if (plain) return;
    // Rails: t(name, scope: 'admin.roles') or scope: [:admin, :roles]
    for (const [, one, list] of text.matchAll(/\bscope:\s*(?:['"]([\w.]+)['"]|\[([^\]\n]*)\])/g)) {
      const group = one ?? (list?.match(/\w+/g) ?? []).join('.');
      if (group) note(asked, group, path);
    }
    if (/\.(?:rb|erb|haml|slim)$/.test(path)) {
      // t(:title, scope: i18n_scope), t(:title, scope:) and t(name, scope: :spree)
      for (const [, key] of text.matchAll(/(?<![\w$])t(?:ranslate)?\(\s*(?::|["'])([\w.]+)["']?\s*,[^()]{0,200}?\bscope:\s*(?![\s"'[])/g)) note(endings, '.' + key, path);
      for (const [, group] of text.matchAll(/(?<![\w$])t(?:ranslate)?\(\s*(?![:"'])[^,\n]+,[^\n]{0,200}?\bscope:\s*:(\w+)/g)) note(direct, group, path);
      for (const [, group] of text.matchAll(/\b\w*scope\s*=\s*["'](\w+\.[\w.]+)["']/g)) note(asked, group, path);
    }
    // defineMessages('components.Card', { title: 'Card' })
    for (const [,, group] of text.matchAll(/\bdefineMessages\(\s*(['"`])([\w.-]+)\1\s*,/g)) note(asked, dotted(group), path);
    for (const match of text.matchAll(literal)) {
      const value = match[1] ?? match[2] ?? match[3], end = match.index + match[0].length;
      if (/[^\p{L}\p{N}_$.:/-]/u.test(value)) note(spoken, value, path);
      const parts = value.split(inserted);
      if (parts.length > 1) pattern(parts, path, asks.test(text.slice(Math.max(0, match.index - 30), match.index)));
      else if (!/\s/.test(value)) {
        if ((path.endsWith('.php') ? /^\s*\.(?!=)/ : /^\s*(?:\+|<<|~)(?!=)/).test(text.slice(end, end + 12))) pattern([value, ''], path);
        if (/^[._:/-]/.test(value) && (path.endsWith('.php') ? /\.\s*$/ : /[+~]\s*$/).test(text.slice(Math.max(0, match.index - 12), match.index))) pattern(['', value], path);
      }
    }
    if (/\.swift$/i.test(path)) for (const one of swiftTexts(text)) if (one.includes(HOLE)) note(swift, one, path);
    translates ||= /(?<![\w$])translate\(\s*['"]\w+['"]/.test(text);
    defaults ||= /\b(?:defaultVariables|defaultTranslationValues)\b/.test(text);
    if (!tests.test(path) && !/\.(?:md|css)$|(?:^|\/)(?:public|static|build)\/|_ide_helper/i.test(path) && !/^.{5000}/m.test(text)) for (const { index, text: call } of variablePlaces(text)) places.push({ file: path, line: text.slice(0, index).split('\n').length, text: call });
    if (!tests.test(path)) for (const entry of shownTexts(path, text)) shown.push({ ...entry, file: path });
    let line = 1, start = 0;
    const opens = /^\s*(?:\/\/|\/?\*|#|<!--|\{\{--)/;
    let comment = opens.test(text.slice(0, 200));
    for (const match of text.matchAll(calls)) {
      // Count on from the last call, as a file can have thousands of them.
      for (let next; (next = text.indexOf('\n', start)) >= 0 && next < match.index;) {
        start = next + 1;
        line++;
        comment = opens.test(text.slice(start, start + 200));
      }
      if (comment) continue;
      if (!called.has(match[2])) called.set(match[2], []);
      const end = match.index + match[0].length;
      called.get(match[2]).push({ file: path, line, standard: standard.test(text.slice(end, end + 200)) });
    }
  }
  function refer(text) {
    // slang: "@:.minutes" is a neighbour.
    for (const [, key] of text.matchAll(/@:\.([\w.]+)/g)) note(endings, '.' + key, 'the translations');
    for (const [, a, b, c] of text.matchAll(/\$t\(\s*([^),\s]+)|@(?:\.\w+)?:[({']*([\w.-]+)|@(?:string|plurals)\/(\w+)/g)) note(words, dotted(a ?? b ?? c), 'the translations');
  }
  let regexes;
  const ready = () => { regexes = [...patterns].map(([source, path]) => [new RegExp(source, 'u'), path]); };

  /** Where could the code use this key? Returns a path, or undefined. */
  function use(path, catalog) {
    if (keep(path)) return 'the settings';
    // The forms of a text in a string catalog are no keys.
    if (/\.xcstrings$/i.test(catalog)) path = path.slice(0, 1);
    if (/\.json$/i.test(catalog)) path = path.map(part => String(part).replace(/(?<=\w)\([\w\s,=]+\)$/, ''));
    if (laravel.test(catalog) || /(?:^|\/)vendor\//.test(catalog) || system.test(catalog) || (/\.xml$/i.test(catalog) && libraries.test(path[0]))) return 'the framework';
    const key = path.join('.'), name = nameOf(catalog);
    if (/\.ya?ml$/i.test(catalog) && rails.test(key + '.')) return 'the framework';
    // Rails takes the subject of an e-mail from "order_mailer.confirm.subject".
    const [, mailer, action] = /^(\w+(?:\.\w+)*)\.(\w+)\.subject$/.exec(key) ?? [];
    if (mailer && /\.ya?ml$/i.test(catalog)) for (const [file, text] of files) if (file.endsWith('/' + mailer.replaceAll('.', '/') + '.rb') && new RegExp('\\bdef ' + action + '\\b').test(text)) return file;
    if (direct.size && direct.has(path.slice(0, -1).join('.'))) return direct.get(path.slice(0, -1).join('.'));
    if (swift.size && key.includes('%') && swift.has(withoutValues(key))) return swift.get(withoutValues(key));
    if (/\.resx$/i.test(catalog)) {
      // Windows Forms names the texts of a window after its controls, as in "$this.Text" and "button1.ToolTipText".
      const [, control] = /^(\$this|[\p{L}\p{N}_]+)\.\w+$/u.exec(key) ?? [];
      if (control === '$this') return 'the framework';
      if (control && words.has(control)) return words.get(control);
      // The code asks for "Save as" with Resources.Save_as.
      const property = key.replace(/[^\p{L}\p{N}_]/gu, '_');
      if (words.has(property)) return words.get(property);
    }
    // Xcode names the texts of a storyboard after its objects.
    if (/^\w{3}-\w{2}-\w{3}\./.test(key)) return words.get(key.slice(0, 10)) ?? undefined;
    const names = [dotted(key), name + '.' + dotted(key)];
    const built = () => regexes.find(([regex]) => names.some(text => regex.test(text)))?.[1];
    if (/[^\p{L}\p{N}_$.:/-]/u.test(key)) {
      const spelled = [key, JSON.stringify(key).slice(1, -1), key.replaceAll("'", "\\'")];
      for (const part of spelled) if (spoken.has(part)) return spoken.get(part);
      const place = [...files].find(([, text]) => spelled.some(part => text.includes(part)))?.[0] ?? built();
      // useTranslations('profile') and t('k+-badge')
      if (place === undefined && path.length > 1 && quoted.has(dotted(path.slice(0, -1).join('.'))) && spoken.has(String(path.at(-1)))) return spoken.get(String(path.at(-1)));
      if (place !== undefined || !/\s/.test(key)) return place;
      // <Trans>Read the <Link>guide</Link></Trans> has the key "Read the <2>guide</2>".
      const parts = fold(key).split(/<\/?\w+\s*\/?>|\{\{[^}]*\}\}/).map(part => part.trim()).filter(part => part.length > 3).sort((a, b) => b.length - a.length);
      if (!parts.length) return undefined;
      for (const [path, text] of files) if (!folded.has(path)) folded.set(path, data.test(path) ? '' : fold(text));
      return [...folded].find(([, text]) => text.includes(parts[0]))?.[0];
    }
    const wanted = new Set([dotted(key)]);
    for (const one of [...wanted]) {
      wanted.add(one.replace(plural, ''));
      // "Saved." ends a sentence.
      wanted.add(one.replace(/[.-]+$/, ''));
      wanted.add(one.replaceAll(/[.-]/g, '_'));
      if (contexts && /_[^_.]+$/.test(one)) wanted.add(one.slice(0, one.lastIndexOf('_')));
    }
    if (wholes.size) for (let i = 1; i <= path.length; i++) if (wholes.has(path.slice(0, i).join('.'))) return wholes.get(path.slice(0, i).join('.'));
    for (const one of wanted) {
      if (words.has(one)) return words.get(one);
      const parts = one.split('.');
      for (let i = 1; i < parts.length; i++) {
        const group = parts.slice(0, i).join('.'), rest = parts.slice(i).join('.');
        // useTranslations('cart') and t('title'), or t('.title') in a Rails view, or a whole group.
        if (quoted.has(group) && quoted.has(rest)) return words.get(rest);
        if (endings.has('.' + rest)) return endings.get('.' + rest);
        if (asked.has(group)) return asked.get(group);
      }
    }
    return built();
  }

  /** Is this file a list of records, such as units with a name and a plural, that the code reads as a whole? */
  function isData(source, node) {
    const groups = [...node.items ?? []], nested = groups.filter(([, child]) => child.type === 'object');
    if (/(?:^|\/)(?:date|time|dateTime|datetime|number)[-_]?formats?[/.]/i.test(source)) return true;
    if (!/\.(?:json|ya?ml|[cm]?[jt]s|php)$/i.test(source) || nested.length < 4 || nested.length < groups.length * 0.9) return false;
    let total = 0, named = 0;
    const file = nameOf(source);
    (function walk(node, parts) {
      for (const [key, child] of node.items) {
        const own = [...parts, dotted(String(key))];
        if (child.items) { walk(child, own); continue; }
        const full = own.join('.');
        total++;
        if (words.has(full) || words.has(file + '.' + full) || called.has(full)) named++;
      }
    })(node, []);
    const scopes = nested.filter(([key]) => asked.has(dotted(String(key))) || asked.has(file) || quoted.has(dotted(String(key)))).length;
    // Records have the same fields.
    const shapes = new Map();
    for (const [, child] of nested) for (const key of child.items.keys()) shapes.set(key, (shapes.get(key) ?? 0) + 1);
    const alike = nested.length > 9 && [...shapes.values()].filter(count => count >= nested.length * 0.9).length > 1;
    return total > 0 && named <= total * 0.02 && (alike || scopes <= nested.length * 0.3);
  }

  /** Keys that the code asks for and no source has. "sources" are [path, node]. Returns [{ source, file, issues }]. */
  function undefinedKeys(sources, ignored = () => false) {
    const known = new Set(), groups = new Map();
    for (const [path, node] of sources) {
      const name = nameOf(path);
      const add = parts => { for (let i = 0; i < parts.length; i++) known.add(parts.slice(i).join('.')); };
      note(groups, name, path);
      (function walk(node, parts) {
        for (const [key, child] of node.items ?? []) {
          const own = [...parts, ...dotted(String(key)).split('.')];
          for (let i = 1; i <= own.length; i++) add([name, ...own.slice(0, i)]);
          const base = own.join('.').replace(plural, '');
          add([name, ...base.split('.')]);
          if (own.length > 1) note(groups, own[0], path);
          if (child.type === 'object' || child.type === 'array') walk(child, own);
          // A value that is code can hold any key.
          else if (child.type === 'expression') groups.delete(own[0]);
        }
      })(node, []);
    }
    const reports = new Map();
    for (const [key, places] of called) {
      const parts = dotted(key).split('.'), source = groups.get(parts[0]);
      if (!source || keep([key]) || (/\.ya?ml$/i.test(source) && rails.test(parts.join('.') + '.')) || known.has(parts.join('.')) || (parts.length > 2 && known.has(parts.slice(1).join('.')))) continue;
      for (const { file, line, standard } of places) {
        if (tests.test(file) || ignored(file)) continue;
        if (!reports.has(file)) reports.set(file, { source, file, issues: [] });
        const { issues } = reports.get(file);
        if (!issues.some(issue => issue.path[0] === key)) issues.push({ code: 'undefined', severity: standard ? 'warning' : 'error', path: [key], pointer: pointer([key]), line, sourceLine: null });
      }
    }
    for (const report of reports.values()) report.issues.sort((a, b) => a.line - b.line);
    return [...reports.values()].sort((a, b) => a.file < b.file ? -1 : 1);
  }
  /** Places that show a text without one of its variables. "sources" as above. Returns [{ source, file, issues }]. */
  function unfilledTexts(sources, ignored = () => false) {
    // Some variables are set once for all texts.
    if (defaults) return [];
    const texts = new Map(), single = new Set();
    const put = (key, source, value) => { if (!texts.has(key)) texts.set(key, new Map()); const own = texts.get(key); own.set(source, [...own.get(source) ?? [], value]); };
    for (const [source, node] of sources) {
      let double = 0, plain = 0;
      (function walk(node, parts) {
        for (const [key, child] of node.items ?? []) {
          const own = [...parts, String(key)], full = own.join('.');
          if (child.items) { walk(child, own); continue; }
          if (child.type !== 'string') { put(full, source, null); continue; }
          if (/\{\{\s*[\w.-]+\s*[,}]/.test(child.value)) double++;
          else if (/\{\s*\w+\s*\}/.test(child.value)) plain++;
          put(full, source, child.value);
          if (plural.test(full)) put(full.replace(plural, ''), source, child.value);
        }
      })(node, []);
      // i18next only fills {{name}}, so {name} is plain text there.
      if (double > plain) single.add(source);
    }
    const reports = new Map();
    for (const { file, line, key, scopes, ...entry } of shown) {
      if (ignored(file) || keep([key])) continue;
      const [, group, rest] = /^([\w/-]+)[:.](.+)$/s.exec(key) ?? [];
      const named = group && [...texts.get(rest) ?? []].filter(([source]) => nameOf(source) === group || source.includes('/' + group + '.'));
      let found = scopes.length ? scopes.flatMap(scope => [...texts.get(scope + '.' + key) ?? []]) : named?.length ? named : [...texts.get(key) ?? []];
      if (scopes.length > 1 && found.length !== 1) found = [];
      const missing = found.map(([source, values]) => [source, values.includes(null) ? [] : unfilled(entry, values).filter(raw => !single.has(source) || raw.startsWith('{{'))]);
      // The same key in several files can be any of them.
      if (!missing.length || missing.some(([, list]) => !list.length)) continue;
      const [source, list] = missing[0], open = list.filter(raw => !files.get(file).includes("'" + raw) && !files.get(file).includes('"' + raw));
      if (!open.length) continue;
      if (!reports.has(file)) reports.set(file, { source, file, issues: [] });
      if (reports.get(file).issues.some(issue => issue.path[0] === key && issue.missing.join() === open.join())) continue;
      // A text without any values may be completed later.
      reports.get(file).issues.push({ code: 'unfilled', severity: entry.some ? 'error' : 'warning', path: [key], pointer: pointer([key]), line, sourceLine: null, missing: open, given: [...new Set(entry.names)] });
    }
    return [...reports.values()].sort((a, b) => a.file < b.file ? -1 : 1);
  }
  /** The files of the app that show a text of these sources. */
  function usingFiles(sources) {
    const known = new Set(), files = new Set();
    for (const [path, node] of sources) (function walk(node, parts) {
      for (const [key, child] of node.items ?? []) {
        const own = [...parts, dotted(String(key))], full = own.join('.');
        for (const name of [full, full.replace(plural, '')]) known.add(name).add(nameOf(path) + '.' + name);
        walk(child, own);
      }
    })(node, []);
    for (const { file, key } of shown) if (known.has(dotted(key))) files.add(file);
    for (const [key, places] of called) if (known.has(dotted(key))) for (const { file } of places) if (!tests.test(file)) files.add(file);
    return [...files];
  }

  /** Everything that is wrong in the code, by file. */
  function codeIssues(sources, ignored) {
    const reports = new Map();
    for (const { source, file, issues } of [...undefinedKeys(sources, ignored), ...unfilledTexts(sources, ignored)]) {
      const key = source + '\0' + file;
      if (reports.has(key)) reports.get(key).issues.push(...issues);
      else reports.set(key, { source, file, issues: [...issues] });
    }
    for (const { issues } of reports.values()) issues.sort((a, b) => a.line - b.line);
    return [...reports.values()].sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  }
  return { add, finish(catalogs = []) {
    catalogs.forEach(refer);
    ready();
    return { use, isData, places: places.filter(({ text }) => translates || !text.startsWith('translate')), undefinedKeys, unfilledTexts, codeIssues, usingFiles, size: files.size };
  } };
}

/** Read the sources for undefinedKeys(). Unreadable ones are left out, as the check reports them. */
export function readSources(paths, read) {
  // gettext and Angular collect the texts from the code themselves.
  return [...paths].filter(path => !/\.(?:po|xliff?|xlf)$/i.test(path)).flatMap(path => {
    try {
      const text = read(path), locale = localeOf(path);
      return [[path, readPair(text, text, { format: formatOf(path), locale, sourceLocale: locale })[0]]];
    } catch { return []; }
  });
}
