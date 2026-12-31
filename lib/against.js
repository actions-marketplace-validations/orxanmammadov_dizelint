import { isAbsolute, posix, relative, sep } from 'node:path';
import { check, formatOf } from './check.js';
import { absentFile } from './discover.js';
import { identity } from './baseline.js';
import { contents, git } from './history.js';
import { leaves } from './outdated.js';
import { readSources } from './usage.js';

/** Texts that were there before are not the reader's problem now: tells which findings a branch or commit has already. */
export function openPast(ref, { read, decode, root = '.' }) {
  const ask = (...args) => git(root, args).toString('utf8');
  const prefix = ask('rev-parse', '--show-prefix').trim();
  try { ask('rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{commit}'); }
  catch { throw new Error('Cannot find the branch or commit ' + ref + '. In CI, fetch all of the history first, as with fetch-depth: 0'); }
  let base;
  // Work that others added to the branch in the meantime does not count.
  try { base = ask('merge-base', '--end-of-options', ref, 'HEAD').trim(); }
  catch { throw new Error('No common commit with ' + ref + '. If the history is cut off, fetch all of it, as with fetch-depth: 0'); }
  const nameOf = file => posix.normalize(prefix + (isAbsolute(file) ? relative(root, file) : file).split(sep).join('/'));
  const list = (...args) => ask(...args).split('\0').filter(Boolean);
  const added = new Set(list('ls-files', '--others', '--exclude-standard', '--full-name', '-z', '--', posix.normalize(prefix.replace(/[^/]+\//g, '../') || '.')));
  const changed = new Set([...list('diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', base), ...added]);
  const texts = new Map();
  const before = file => {
    if (!changed.has(nameOf(file))) return read(file);
    if (!texts.has(file)) {
      const old = contents(root, [base + ':' + nameOf(file)]).get(base + ':' + nameOf(file));
      let text;
      try { text = old && decode(old.data, formatOf(file)).text; } catch { /* unreadable at that time */ }
      texts.set(file, text);
    }
    return texts.get(file);
  };
  const seen = new Map();
  function findingsOf({ source, target, locale }, options) {
    const key = [source, target, locale].join('\0');
    if (seen.has(key)) return seen.get(key);
    const found = new Set(), original = before(source), text = before(target);
    seen.set(key, found);
    if (original === undefined) return found;
    if (text === undefined) return found.add(identity(source, target, absentFile, locale));
    try { for (const issue of check(original, text, options).issues) found.add(identity(source, target, issue, locale)); }
    catch { /* it could not be read then, so everything is new */ }
    return found;
  }
  let lines;
  const catalogs = new Map();
  // The texts at and below a key, as one string.
  const textAt = (source, place, get) => {
    const key = source + '\0' + (get === before);
    if (!catalogs.has(key)) catalogs.set(key, readSources([source], file => { const text = get(file); if (text === undefined) throw new Error(); return text; }).flatMap(([, tree]) => [...leaves(tree)].map(({ path, node }) => ['/' + path.join('/').replace(/[.:]/g, '/'), node.value])));
    // The code writes "cart.title" or "shop:cart.title", where "shop" is the file.
    const asked = place.replace(/[.:]/g, '/');
    return JSON.stringify(catalogs.get(key).filter(([name]) => asked.endsWith(name) || name.startsWith(asked + '/')));
  };
  return {
    /** Did this pair of files have the finding already? */
    had(pair, issue, options) {
      if (![pair.source, pair.target].some(file => changed.has(nameOf(file)))) return true;
      return findingsOf(pair, options).has(identity(pair.source, pair.target, issue, pair.locale));
    },
    /** The same for a finding in the code: neither its line nor the text it asks for changed. */
    hadInCode(source, file, issue) {
      lines ??= changedLines(ask('diff', '--unified=0', '--no-color', '--no-renames', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', base));
      const name = nameOf(file);
      if (added.has(name) || lines.get(name)?.some(([from, to]) => issue.line >= from && issue.line <= to)) return false;
      if (!changed.has(nameOf(source)) || !issue.pointer) return true;
      return textAt(source, issue.pointer, before) === textAt(source, issue.pointer, read);
    }
  };
}

/** The new and changed lines of each file in a diff without context, as in Map { 'a.js' => [[3, 5]] }. */
export function changedLines(diff) {
  const files = new Map();
  let file, left = 0, right = 0;
  for (const line of diff.split('\n')) {
    // Inside a hunk a removed "-- x" looks like the head of a file.
    if (left > 0 && line.startsWith('-')) { left--; continue; }
    if (right > 0 && line.startsWith('+')) { right--; continue; }
    if (line.startsWith('+++ ')) { file = line.slice(4).replace(/\t$/, '').replace(/^"(.*)"$/, '$1').replace(/^b\//, ''); files.set(file, []); continue; }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    [left, right] = [Number(hunk[1] ?? 1), Number(hunk[3] ?? 1)];
    if (right) files.get(file)?.push([Number(hunk[2]), Number(hunk[2]) + right - 1]);
  }
  return files;
}
