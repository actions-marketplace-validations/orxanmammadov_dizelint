import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, sep } from 'node:path';
import { formatOf, localeOf, pointer, readPair } from './check.js';

// Looks for translation keys in the code of a project. Code can build a key from parts,
// so a key counts as used as soon as something in the code could mean it.
const code = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|php|rb|erb|haml|slim|py|java|kts?|swift|mm?|dart|cs|cshtml|razor|go|rs|twig|hbs|ejs|pug|liquid|mdx|xml|xib|storyboard|plist)$/i;
const generated = /\.min\.js$|\.d\.ts$/i;
const tests = /(?:^|\/)(?:tests?|__tests__|__mocks__|specs?|stories|e2e|fixtures)\/|[._-](?:test|spec|stories)\.\w+$/i;
const token = /[\p{L}\p{N}_$][\p{L}\p{N}_$.:/-]*/gu;
const literal = /'((?:\\.|[^'\\\n]){2,200})'|"((?:\\.|[^"\\\n]){2,200})"|`((?:\\.|[^`\\]){2,200})`/g;
const inserted = /\$\{[^}]*\}|#\{[^}]*\}|\{\$[^}]*\}|\$\w+(?:->\w+)*|\\\([^)]*\)|%[sd@]|\{\w*\}/g;
const calls = /(?:(?<![\w$])(?:\$?tc?|trans|trans_choice|__|translate|@lang)\(\s*|\bi18nKey=\{?\s*|\bkeypath=|<FormattedMessage\s+id=\{?|\bformatMessage\(\s*\{\s*id:\s*)(['"`])([\w-]+(?:[.:/][\w-]+)+)\1(?!\s*[+.])/g;
const asks = /(?<![\w$])(?:\$?tc?|trans|trans_choice|__|translate|@lang)\(\s*$/;
// With a default text the user sees that, in one language.
const standard = /^\s*,\s*(?:['"`]|(?:\{[^}]*?)?\bdefault(?:Value)?:)/;
const plural = /[_.](?:zero|one|two|few|many|other|plural|\d+)$/;
// Frameworks read these keys themselves.
const rails = /^(?:active(?:record|model)|errors|helpers|date|time|datetime|number|support|devise|simple_form|will_paginate|i18n|views\.pagination)\./;
const laravel = /(?:^|\/)(?:validation|auth|passwords|pagination)\.php$/;
const system = /(?:^|\/)(?:InfoPlist|AppShortcuts|Intents)\.(?:strings|stringsdict|xcstrings)$/;

const dotted = text => text.replace(/[:/]+/g, '.');
const quote = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameOf = path => posix.basename(path).replace(/\.\w+$/, '');

/** Read the code below some folders. "skip" holds the paths of the catalogs. */
export function readCode(folders, { skip = new Set(), ignored = () => false, root = '.' } = {}) {
  const files = [];
  function walk(inside) {
    for (const entry of readdirSync(join(root, inside), { withFileTypes: true })) {
      const path = posix.join(inside, entry.name);
      if (skip.has(path) || ignored(path)) continue;
      if (entry.isDirectory()) {
        if (/^(?:\.|(?:node_modules|bower_components|dist|coverage|Pods)$)/.test(entry.name)) continue;
        if (entry.name === 'vendor' && existsSync(join(root, path, 'autoload.php'))) continue;
        walk(path);
      } else if (entry.isFile() && code.test(path) && !generated.test(path)) {
        const full = join(root, path);
        // Larger files are bundles.
        if (statSync(full).size <= 1_000_000) files.push([path, readFileSync(full, 'utf8')]);
      }
    }
  }
  for (const folder of new Set(folders.map(path => posix.normalize(path.split(sep).join('/')).replace(/(?<=.)\/$/, '')))) walk(folder);
  return new Map(files);
}

/** Index code: a Map of path to text. "catalogs" are texts of the source language, which can refer to other texts. */
export function findUses(files, catalogs = []) {
  const words = new Map(), quoted = new Set(), endings = new Map(), patterns = new Map(), called = new Map(), asked = new Map();
  let contexts = false;
  const note = (map, key, path) => { if (!map.has(key)) map.set(key, path); };
  function pattern(parts, path, sure) {
    const text = parts.map(dotted);
    if (!sure && (parts.some(part => /[^\p{L}\p{N}_.:/-]/u.test(part)) || !/[._]/.test(text.join('')) && parts[0].length < 4)) return;
    if ((text.join('').match(/\p{L}/gu) ?? []).length < 3) return;
    note(patterns, '(?:^|\\.)' + text.map(quote).join('.+') + '$', path);
  }
  for (const [path, text] of files) {
    contexts ||= /[{,]\s*context\s*[:,}]/.test(text);
    for (const { 0: found, index } of text.matchAll(token)) {
      const word = dotted(found.replace(/[.:/-]+$/, '')), before = text[index - 1] ?? '', parts = word.split('.');
      const literal = /['"`]/.test(before);
      if (literal) quoted.add(word);
      if (literal && asks.test(text.slice(Math.max(0, index - 30), index - 1))) note(asked, word, path);
      if (before === '.' && /['"`]/.test(text[index - 2] ?? '')) note(endings, '.' + word, path);
      // A plain word is a variable or prose.
      if (parts.length === 1 && !literal && !/[./:@]/.test(before)) continue;
      const first = Math.max(0, parts.length - 10);
      for (let from = first; from < parts.length; from++) for (let to = from + 1; to <= parts.length; to++) note(words, parts.slice(from, to).join('.'), path);
    }
    for (const match of text.matchAll(literal)) {
      const value = match[1] ?? match[2] ?? match[3], end = match.index + match[0].length;
      const parts = value.split(inserted);
      if (parts.length > 1) pattern(parts, path, asks.test(text.slice(Math.max(0, match.index - 30), match.index)));
      else if (!/\s/.test(value)) {
        if ((path.endsWith('.php') ? /^\s*\.(?!=)/ : /^\s*(?:\+|<<|~)(?!=)/).test(text.slice(end, end + 12))) pattern([value, ''], path);
        if (/^[._:/-]/.test(value) && (path.endsWith('.php') ? /\.\s*$/ : /[+~]\s*$/).test(text.slice(Math.max(0, match.index - 12), match.index))) pattern(['', value], path);
      }
    }
    for (const match of text.matchAll(calls)) {
      const start = text.lastIndexOf('\n', match.index) + 1;
      if (/^\s*(?:\/\/|\/?\*|#|<!--|\{\{--)/.test(text.slice(start, match.index))) continue;
      if (!called.has(match[2])) called.set(match[2], []);
      called.get(match[2]).push({ file: path, line: text.slice(0, match.index).split('\n').length, standard: standard.test(text.slice(match.index + match[0].length, match.index + match[0].length + 200)) });
    }
  }
  for (const text of catalogs) {
    for (const [, a, b, c] of text.matchAll(/\$t\(\s*([^),\s]+)|@(?:\.\w+)?:[({']*([\w.-]+)|@(?:string|plurals)\/(\w+)/g)) note(words, dotted(a ?? b ?? c), 'the translations');
  }
  const regexes = [...patterns].map(([source, path]) => [new RegExp(source, 'u'), path]);

  /** Where could the code use this key? Returns a path, or undefined. */
  function use(path, catalog) {
    if (laravel.test(catalog) || /(?:^|\/)vendor\//.test(catalog) || system.test(catalog)) return 'the framework';
    const key = path.join('.'), name = nameOf(catalog);
    if (/\.ya?ml$/i.test(catalog) && rails.test(key + '.')) return 'the framework';
    // Xcode names the texts of a storyboard after its objects.
    if (/^\w{3}-\w{2}-\w{3}\./.test(key)) return words.get(key.slice(0, 10)) ?? undefined;
    const names = [dotted(key), name + '.' + dotted(key)];
    const built = () => regexes.find(([regex]) => names.some(text => regex.test(text)))?.[1];
    if (/[^\p{L}\p{N}_$.:/-]/u.test(key)) {
      const spelled = [key, JSON.stringify(key).slice(1, -1), key.replaceAll("'", "\\'")];
      return [...files].find(([, text]) => spelled.some(part => text.includes(part)))?.[0] ?? built();
    }
    const wanted = new Set([dotted(key)]);
    for (const one of [...wanted]) {
      wanted.add(one.replace(plural, ''));
      wanted.add(one.replaceAll(/[.-]/g, '_'));
      if (contexts && /_[^_.]+$/.test(one)) wanted.add(one.slice(0, one.lastIndexOf('_')));
    }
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

  /** Keys that the code asks for and no source has. "sources" are [path, node]. Returns [{ source, file, issues }]. */
  function undefinedKeys(sources) {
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
      if (!source || (/\.ya?ml$/i.test(source) && rails.test(parts.join('.') + '.')) || known.has(parts.join('.')) || (parts.length > 2 && known.has(parts.slice(1).join('.')))) continue;
      for (const { file, line, standard } of places) {
        if (tests.test(file)) continue;
        if (!reports.has(file)) reports.set(file, { source, file, issues: [] });
        const { issues } = reports.get(file);
        if (!issues.some(issue => issue.path[0] === key)) issues.push({ code: 'undefined', severity: standard ? 'warning' : 'error', path: [key], pointer: pointer([key]), line, sourceLine: null });
      }
    }
    for (const report of reports.values()) report.issues.sort((a, b) => a.line - b.line);
    return [...reports.values()].sort((a, b) => a.file < b.file ? -1 : 1);
  }
  return { use, undefinedKeys, size: files.size };
}

/** Read the sources for undefinedKeys(). Unreadable ones are left out, as the check reports them. */
export function readSources(paths, read) {
  return [...paths].flatMap(path => {
    try {
      const text = read(path), locale = localeOf(path);
      return [[path, readPair(text, text, { format: formatOf(path), locale, sourceLocale: locale })[0]]];
    } catch { return []; }
  });
}
