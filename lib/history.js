import { execFileSync } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';
import { emptyCatalog, readPair } from './check.js';
import { leaves, outdated, reworded, sourceOf, wordsOf } from './outdated.js';

/** Runs Git in a folder. Settings that could start another program are off. */
function git(folder, args, input) {
  try {
    return execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '--literal-pathspecs', ...args],
      { cwd: folder, input, maxBuffer: 2 ** 30, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' } });
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Git is needed to find outdated translations');
    throw new Error('Git: ' + (String(error.stderr ?? '').trim().split('\n')[0] || error.message));
  }
}

// Git gives lines that are not committed yet the number zero.
const isNew = commit => /^0+$/.test(commit.id);

/** Which commit wrote each line, as in [{ commit, time }]. */
function blame(folder, name) {
  const commits = new Map(), lines = [];
  let commit;
  for (const line of git(folder, ['blame', '-w', '-M', '--no-textconv', '--porcelain', '--', name]).toString('utf8').split('\n')) {
    const head = /^([0-9a-f]{40,64}) \d+ (\d+)/.exec(line);
    if (head) {
      commit = commits.get(head[1]) ?? { id: head[1], time: 0 };
      commits.set(head[1], commit);
      lines[Number(head[2])] = commit;
    } else if (line.startsWith('author-time ')) commit.time = Number(line.slice(12));
  }
  return lines;
}

/** The latest commit that touched a text, which can continue on the lines below its key. */
function touched(commits, rows, node) {
  const all = wordsOf(node.value).join('');
  let latest = commits[node.line];
  for (let line = node.line + 1; line <= rows.length; line++) {
    const words = wordsOf(rows[line - 1]).join('');
    if (!words || !all.includes(words)) break;
    if (commits[line] && latest && (isNew(commits[line]) || (!isNew(latest) && commits[line].time > latest.time))) latest = commits[line];
  }
  return latest;
}

/** Reads many files of earlier commits with one program start. */
function contents(folder, names) {
  const found = new Map();
  for (let i = 0; i < names.length; i += 200) {
    const part = names.slice(i, i + 200), out = git(folder, ['cat-file', '--batch'], part.join('\n') + '\n');
    let at = 0;
    for (const name of part) {
      const end = out.indexOf(10, at), size = /^(\S+) blob (\d+)$/.exec(out.toString('utf8', at, end));
      at = end + 1;
      if (!size) continue;
      found.set(name, { id: size[1], data: out.subarray(at, at + Number(size[2])) });
      at += Number(size[2]) + 1;
    }
  }
  return found;
}

/**
 * Finds translations whose source text was reworded after they were written.
 * "targets" are [{ target, options }], "read" returns the text of a file and "decode" turns old bytes into text.
 * With "since", only source texts that changed after that branch or commit count. Returns a Map of options to findings.
 */
export function findOutdated(source, targets, { read, decode, since, root = '.' }) {
  // gettext marks these itself, and an id in XLIFF changes together with its text.
  if (/\.(?:po|xliff?|xlf)$/i.test(source)) return new Map();
  const now = read(source), folder = dirname(resolve(root, source)), name = basename(source);
  if (git(folder, ['rev-parse', '--is-shallow-repository']).toString().trim() === 'true')
    throw new Error('The history is cut off. Fetch all of it, with "git fetch --unshallow" or fetch-depth: 0');
  const top = git(folder, ['rev-parse', '--show-toplevel']).toString().trim();
  const names = [...new Set(git(folder, ['log', '--follow', '--format=', '--name-only', '--', name]).toString('utf8').split('\n').filter(Boolean))];
  if (!names.length) return new Map();
  const changes = blame(folder, name);
  const recent = since === undefined ? null : new Set(git(folder, ['rev-list', '--end-of-options', since + '..HEAD']).toString().split('\n'));
  const split = text => text.split(/\r\n?|\n/), rows = split(now), wanted = new Set(), open = [];
  for (const { target, options } of targets) {
    let tree, original, lines, own;
    try {
      const text = read(target);
      own = split(text);
      [original, tree] = readPair(now, text, options);
      lines = target === source ? changes : blame(dirname(resolve(root, target)), basename(target));
    } catch { continue; }
    for (const { path, node } of leaves(tree)) {
      const current = sourceOf(original, path), written = lines[node.line] && touched(lines, own, node);
      if (!current || !written || isNew(written) || !wordsOf(node.value).length) continue;
      const changed = touched(changes, rows, current);
      // A source text that is older than the translation was only different for a while, or on another branch.
      if (!changed || (!isNew(changed) && (changed.time <= written.time || (recent && !recent.has(changed.id))))) continue;
      wanted.add(written.id);
      open.push({ options, path, node, current, written, changed });
    }
  }
  const files = contents(top, [...wanted].flatMap(id => names.map(path => id + ':' + path))), trees = new Map();
  const before = (id, options) => {
    for (const path of names) {
      const file = files.get(id + ':' + path);
      if (!file) continue;
      if (!trees.has(file.id)) {
        let tree = null;
        try { tree = readPair(decode(file.data, options.format), emptyCatalog[options.format], { ...options, locale: undefined })[0]; } catch { /* unreadable at that time */ }
        trees.set(file.id, tree);
      }
      return trees.get(file.id);
    }
    return null;
  };
  const found = new Map();
  for (const { options, path, node, current, written, changed } of open) {
    const tree = before(written.id, options), old = tree && sourceOf(tree, path);
    if (!old || !wordsOf(old.value).length || !reworded(old.value, current.value)) continue;
    if (!reworded(node.value, current.value)) continue;
    if (!found.has(options)) found.set(options, []);
    found.get(options).push(outdated(path, node, current, old.value, isNew(changed) ? undefined : new Date(changed.time * 1000).toISOString().slice(0, 10)));
  }
  return found;
}

/** Findings of many languages as one list of source texts, those with the most languages first. Entries are { source, label, issue }. */
export function groupOutdated(entries) {
  const groups = new Map();
  for (const { source, label, issue } of entries) {
    const id = JSON.stringify([source, issue.sourceLine, issue.before]);
    if (!groups.has(id)) groups.set(id, { source, ...issue, languages: new Set() });
    groups.get(id).languages.add(label);
  }
  return [...groups.values()].map(group => ({ ...group, languages: [...group.languages].sort() })).sort((a, b) => b.languages.length - a.languages.length);
}

/** The part of both texts around their first difference, short enough for one line. */
export function excerpts(before, after, width = 100) {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  const from = Math.max(before.length, after.length) <= width ? 0 : Math.max(0, start - 30);
  return [before, after].map(text => (from ? '…' : '') + [...text.slice(from)].slice(0, width).join('') + (text.length > from + width ? '…' : ''));
}
