import { execFileSync, spawn } from 'node:child_process';
import { basename, dirname } from 'node:path/posix';
import { createInterface } from 'node:readline';
import { localeOf } from './check.js';
import { isCode, isTest, swiftTexts, withoutValues } from './usage.js';

const plural = /[_.](?:zero|one|two|few|many|other|plural)$/;
const quoted = /(["'`])((?:\\.|(?!\1)[^\\]){2,300})\1|\bR\.(?:string|plurals)\.(\w+)|@(?:string|plurals)\/(\w+)|\$\{(\w+)\}/g;
const asks = /(?:(?<![\w$])(?:\$?tc?|trans|trans_choice|__|translate|@lang|Text|String|NSLocalizedString)\(\s*(?:localized:\s*)?|\b(?:i18nKey|keypath|id)=\{?\s*|\bid:\s*)$/;

// Older texts, also of languages that were removed, are no code.
const isCatalog = path => /(?:^|\/)values[^/]*\/[^/]*\.xml$/.test(path) || /\.(?:strings|stringsdict)$/i.test(path) || /^[a-z]{2}(?:[-_]|$)/i.test(localeOf(path) ?? '');

/** Is a part of the history missing here? */
function isCut(root) {
  try { return execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'true'; }
  catch { return true; }
}

/**
 * Finds the commits in which the code stopped using texts. A text that the code once used was left behind,
 * and one that it never used may be requested by something else. "wanted" is a list of [path, catalog].
 * Returns { found, complete }, where found is a Map of the entries of "wanted" to { commit, date, file }.
 */
export async function lastUses(wanted, { catalogs = [], root = '.', seconds = 45 } = {}) {
  const found = new Map(), keys = new Map();
  for (const entry of wanted) {
    const [path, catalog] = entry, key = /\.xcstrings$/i.test(catalog) ? String(path[0]) : path.join('.'), own = key.replace(plural, '');
    const file = basename(catalog).replace(/\.\w+$/, '');
    for (const name of new Set([key, own, file + '.' + own, file + ':' + own, withoutValues(key)])) keys.set(name, [...keys.get(name) ?? [], entry]);
  }
  if (!keys.size) return { found, complete: true };
  const folders = [...new Set(catalogs.map(dirname))].filter(folder => folder !== '.'), hidden = new Set(catalogs.map(path => './' + path).map(path => path.replace(/^(?:\.\/)+/, '')));
  const exclude = ['**/node_modules/**', '**/dist/**', '**/build/**', '**/public/**', '**/static/**', '**/vendor/**', '**/*.min.js', '**/*.json', '**/*.lock', '**/*.svg', '**/*.md', '**/*.y*ml', '**/*.map', '**/*.po'].map(glob => ':(exclude,glob)' + glob);
  const git = spawn('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', 'log', '-p', '-U0', '--relative', '--no-merges', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv',
    '--src-prefix=a/', '--dst-prefix=b/', '--format=%x01%h %as', '--', '.', ...exclude, ...folders.map(folder => ':(exclude,literal)' + folder)],
  { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' } });
  const ended = new Promise(done => { git.on('error', () => done(false)); git.on('close', code => done(code === 0)); });
  let stopped = false, commit, date, file, left = wanted.length;
  const timer = setTimeout(() => { stopped = true; git.kill(); }, seconds * 1000);
  const hit = (name, sure) => {
    for (const entry of keys.get(name) ?? []) {
      // "Result" can be any word, so it has to be asked for.
      if (found.has(entry) || (!sure && /^\p{L}\p{Ll}*$/u.test(name))) continue;
      found.set(entry, { commit, date, file });
      left--;
    }
  };
  for await (const line of createInterface({ input: git.stdout, crlfDelay: Infinity })) {
    if (line[0] === '\x01') [commit, date] = line.slice(1).split(' ');
    else if (line.startsWith('--- ')) {
      file = line.startsWith('--- a/') ? line.slice(6).replace(/\t$/, '') : undefined;
      if (file && (!isCode(file) || isTest(file) || hidden.has(file) || isCatalog(file))) file = undefined;
    } else if (line[0] === '-' && file && line.length < 3000) {
      for (const match of line.matchAll(quoted)) {
        const name = match[2] ?? match[3] ?? match[4] ?? (/\.html?$/i.test(file) ? match[5] : undefined);
        if (name) hit(name.replace(/\\(['"`])/g, '$1'), match[2] === undefined || asks.test(line.slice(Math.max(0, match.index - 40), match.index)));
      }
      if (file.endsWith('.swift')) for (const text of swiftTexts(line)) hit(text, false);
    }
    if (!left) { git.kill(); break; }
  }
  clearTimeout(timer);
  const complete = await ended;
  return { found, complete: !left || (complete && !stopped && !isCut(root)) };
}
