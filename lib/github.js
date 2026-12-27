// Reads public repositories in the browser. Only GET requests, and nothing about the user's own files is sent.
const API = 'https://api.github.com/repos/', RAW = 'https://raw.githubusercontent.com/';
const encoded = path => path.split('/').map(encodeURIComponent).join('/');

/** Understand "owner/name" and addresses such as "https://github.com/owner/name/tree/main/locales". */
export function parseRepository(text) {
  const [, owner, name, kind, rest = ''] =
    /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)?([a-z\d](?:[a-z\d-]*[a-z\d])?)\/([\w.-]+?)(?:\.git)?(?:\/(tree|blob)\/([^?#]+?))?\/?(?:[?#].*)?$/i.exec(text.trim()) ?? [];
  if (!owner || /^\.+$/.test(name)) return null;
  let parts;
  try { parts = rest.split('/').filter(Boolean).map(decodeURIComponent); } catch { return null; }
  if (kind === 'blob') parts.pop();
  return { owner, name, parts };
}

/** Errors have a code that the page translates: "missing", "limit", "large" or "network". */
export class GitHubError extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

// Reads the answer completely, as a connection can also stop halfway.
async function request(url, get, type, tries = 1) {
  let response;
  try {
    response = await get(url);
    if (response.ok) return await response[type]();
  } catch {
    if (tries > 1) return request(url, get, type, tries - 1);
    throw new GitHubError('network');
  }
  if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
    const reset = Number(response.headers.get('x-ratelimit-reset'));
    throw new GitHubError('limit', reset ? new Date(reset * 1000) : undefined);
  }
  throw new GitHubError(response.status === 404 || response.status === 409 ? 'missing' : 'network', response.status);
}

/**
 * List the files of a repository without downloading them. Each has a size and an arrayBuffer()
 * method like the browser's own File, so both kinds can be opened the same way.
 */
export async function openRepository({ owner, name, parts }, get = url => fetch(url, { signal: AbortSignal.timeout(15000) })) {
  const base = API + owner + '/' + name;
  const about = await request(base, get, 'json', 2);
  let branch = about.default_branch, folder = '', tree;
  // A branch may contain "/", so "tree/fix/menu/locales" can be read in several ways.
  for (let size = Math.min(1, parts.length); ; size++) {
    if (size) branch = parts.slice(0, size).join('/');
    folder = parts.slice(size).join('/');
    try {
      tree = await request(base + '/git/trees/' + encodeURIComponent(branch + (folder && ':' + folder)) + '?recursive=1', get, 'json', 2);
      break;
    } catch (error) {
      if (error.code !== 'missing' || size >= Math.min(3, parts.length)) throw error;
    }
  }
  // GitHub leaves out part of a very large list. A partial answer would look complete.
  if (tree.truncated) throw new GitHubError('large');
  const files = new Map();
  for (const { path: inside, type, mode, size } of tree.tree) {
    if (type !== 'blob' || mode === '120000') continue;
    const path = (folder && folder + '/') + inside;
    files.set(path, { size, arrayBuffer: () => request(RAW + owner + '/' + name + '/' + encoded(branch) + '/' + encoded(path), get, 'arrayBuffer', 3) });
  }
  return { owner: about.owner.login, name: about.name, branch, folder, files };
}

/**
 * All changes of a file or folder, newest first, as [{ id, date, path, parent }], also under its earlier names.
 * GitHub returns 100 at a time. Every 100 and every name take a request. If GitHub allows no more of them,
 * the changes so far are returned with the error as "cut".
 */
export async function changesOf({ owner, name, branch }, path, get = url => fetch(url, { signal: AbortSignal.timeout(15000) })) {
  const base = API + owner + '/' + name + '/commits', all = [], names = new Set();
  let from = branch;
  try {
    while (!names.has(path)) {
      names.add(path);
      let last;
      for (let page = 1; ; page++) {
        const part = await request(base + '?per_page=100&page=' + page + '&sha=' + encodeURIComponent(from) + '&path=' + encodeURIComponent(path), get, 'json', 2);
        for (const { sha, commit, parents } of part) all.push({ id: sha, date: commit.committer.date.slice(0, 10), path, parent: parents?.[0]?.sha });
        last = part.at(-1) ?? last;
        if (part.length < 100) break;
      }
      const parent = last?.parents?.[0]?.sha;
      if (!parent) break;
      // The oldest change may have moved the file. A large commit lists its files on several pages.
      let before;
      for (let page = 1; page <= 10 && !before; page++) {
        const { files = [] } = await request(base + '/' + last.sha + '?page=' + page, get, 'json', 2);
        for (const { filename, previous_filename: earlier } of files) {
          const inside = filename === path ? '' : filename.startsWith(path + '/') ? filename.slice(path.length) : null;
          if (inside === null || !earlier?.endsWith(inside)) continue;
          before = earlier.slice(0, earlier.length - inside.length);
          break;
        }
        if (files.length < 300) break;
      }
      if (!before) break;
      from = parent;
      path = before;
    }
  } catch (error) {
    if (error.code !== 'limit' || !all.length) throw error;
    all.cut = error;
  }
  return all;
}

/** Where a translation was when its source had another name. Folders move together. */
export function earlierPath(path, source, before) {
  if (path === source) return before;
  const a = source.split('/'), b = before.split('/');
  while (a.length && b.length && a.at(-1) === b.at(-1)) { a.pop(); b.pop(); }
  const folder = a.length ? a.join('/') + '/' : '';
  return path.startsWith(folder) ? (b.length ? b.join('/') + '/' : '') + path.slice(folder.length) : path;
}

/** A file as it was in a commit, or null if it did not exist. */
export async function fileAt({ owner, name }, id, path, get = url => fetch(url, { signal: AbortSignal.timeout(15000) })) {
  try { return await request(RAW + owner + '/' + name + '/' + id + '/' + encoded(path), get, 'arrayBuffer', 3); }
  catch (error) { if (error.code === 'missing') return null; throw error; }
}

/** Addresses for people. "kind" is "blob" to read a file or "edit" to propose a change. */
export const linkTo = ({ owner, name, branch }, kind, path, line) =>
  'https://github.com/' + owner + '/' + name + (path ? '/' + kind + '/' + encoded(branch) + '/' + encoded(path) + (line ? (kind === 'blob' ? '?plain=1' : '') + '#L' + line : '') : '');

const code = value => '`` ' + String(value).replace(/`+/g, "'").replace(/\s+/g, ' ') + ' ``';
const reasons = {
  placeholder: i => String([...i.missing].sort()) === String([...i.unexpected].sort()) ? 'the order of ' + i.missing.map(code).join(', ') + ' differs, so the wrong values are printed' : [i.missing.length && 'expected ' + i.missing.map(code).join(', '), i.unexpected.length && 'found ' + i.unexpected.map(code).join(', ')].filter(Boolean).join(', '),
  icu: i => 'invalid ICU message, ' + code(i.detail), blank: () => 'empty translation',
  type: i => 'expected ' + i.sourceType + ', found ' + i.targetType, duplicate: i => 'key appears twice, the text on line ' + i.firstLine + ' is lost'
};

/**
 * Describe broken translations for the maintainers, in English Markdown with a link to each line.
 * Missing texts are left out, because unfinished translations are normal. Entries are { path, sourcePath, locale, issues }.
 */
export function describeProblems(repository, entries, { limit = 60 } = {}) {
  const groups = new Map(), seen = new Set();
  let count = 0;
  for (const { path, sourcePath, locale, issues } of entries) for (const issue of issues) {
    if (issue.severity !== 'error' || !reasons[issue.code]) continue;
    const own = issue.side === 'source', file = own ? sourcePath : path, line = own ? issue.sourceLine : issue.line;
    const id = [file, own ? '' : locale, issue.pointer, issue.code].join('\0');
    if (seen.has(id)) continue;
    seen.add(id);
    if (++count > limit) continue;
    const label = own ? 'Source' : locale;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push('- [' + file.split('/').slice(-2).join('/').replace(/[\\[\]]/g, '\\$&') + ':' + line + '](' + linkTo(repository, 'blob', file, line) + ') ' + code(issue.path.join('.')) + ': ' + reasons[issue.code](issue));
  }
  const text = !count ? '' : 'Some translations differ from the source in a way that can break the text on screen.\n\n' +
    [...groups].map(([label, lines]) => '### ' + label + '\n\n' + lines.join('\n')).join('\n\n') + (count > limit ? '\n\n…and ' + (count - limit) + ' more.' : '') + '\n';
  return { count, title: count === 1 ? 'Broken text in a translation' : 'Broken texts in translations', text };
}
