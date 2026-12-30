import { existsSync, readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { ignoring } from './config.js';
import { discover } from './discover.js';
import { summarize } from './summary.js';

const COMMAND = process.env.npm_command === 'exec' ? 'npx dizelint' : 'dizelint';
const PAGE = 'https://orxanmammadov.github.io/dizelint/';
export const broken = ['placeholder', 'icu', 'type', 'duplicate'];
// Catalogs that belong to tests and samples, not to the app.
const samples = ['test', 'tests', '__tests__', '__mocks__', 'spec', 'fixtures', '__fixtures__', 'testdata', 'example', 'examples', 'dist'];

const folderOf = paths => {
  const parts = paths.map(path => posix.dirname(path).split('/'));
  let same = 0;
  while (parts.every(part => same < part.length && part[same] === parts[0][same])) same++;
  return parts[0].slice(0, same).join('/') || '.';
};

/** The language folders below the current folder, for people who did not name one. */
export function findFolders(language, ignore = []) {
  let all;
  const ignored = ignoring(ignore);
  try { all = discover('.', language, { ignored }); }
  catch (error) {
    if (!error.message.startsWith('No ')) throw error;
    throw new Error('No translations found here. Run it in the folder of your project, or name the folder of the texts, as in "' + COMMAND + ' src/locales".' +
      (language ? '' : ' If the original texts are not English, add --source-language, as in --source-language de.'));
  }
  const sample = ignoring(samples), own = all.pairs.filter(pair => !sample(pair.source)), pairs = own.length ? own : all.pairs;
  const groups = new Map();
  for (const { source, target } of pairs) groups.set(source, [...groups.get(source) ?? [source], target]);
  let folders = [...new Set([...groups.values()].map(folderOf))].sort((a, b) => a.length - b.length);
  if (folders.includes('.')) folders = ['.'];
  folders = folders.filter((folder, i) => !folders.slice(0, i).some(outer => folder.startsWith(outer + '/')));
  if (folders.length > 6) folders = [folderOf(folders.map(folder => folder + '/x'))];
  const inside = path => folders[0] === '.' || folders.some(folder => path.startsWith(folder + '/'));
  const left = all.pairs.filter(pair => !pairs.includes(pair) && inside(pair.source));
  return { pairs, folders, ignore: samples.filter(name => left.some(pair => ignoring([name])(pair.source))) };
}

// Built files and documentation hold calls too.
const other = /(?:^|\/)(?:build|docs?|out)\/|^(?:public|static)\/|\.mdx?$/;

/** The folders with the code that shows the texts, for "code" in the settings. */
export function codeFolders(found) {
  const files = found.filter(file => !other.test(file));
  if (!files.length) return undefined;
  const common = folderOf(files);
  if (common !== '.') return [common];
  const tops = [...new Set(files.map(file => file.includes('/') ? file.split('/')[0] : '.'))].sort();
  if (tops.includes('.') || tops.length > 6) return ['.'];
  return tops.map(top => folderOf(files.filter(file => file.startsWith(top + '/'))));
}

const count = (n, one, many = one + 's') => n.toLocaleString('en') + ' ' + (n === 1 ? one : many);
const names = list => list.length > 3 ? list.slice(0, 3).join(', ') + ', …' : list.join(', ');

export function problem(issue) {
  if (issue.code === 'placeholder') {
    const [lost, added] = [issue.missing, issue.unexpected];
    if (issue.quoted) return names(lost) + " is switched off by a single ', which has to be written as ''";
    if (lost.length === 1 && added.length === 1) return lost[0] + ' was written as ' + added[0];
    return [lost.length && names(lost) + (lost.length === 1 ? ' is missing' : ' are missing'), added.length && names(added) + (added.length === 1 ? ' is not in the original' : ' are not in the original')].filter(Boolean).join(', ');
  }
  if (issue.code === 'icu') return 'the ' + (issue.side === 'source' ? 'original' : 'translation') + ' cannot be read, ' + issue.detail;
  if (issue.code === 'foreign') return names(issue.unexpected) + (issue.unexpected.length === 1 ? ' is' : ' are') + ' in the letters of another language';
  if (issue.code === 'link') return names(issue.unexpected) + ' is not a link any more';
  if (issue.code === 'opposite') return 'the same translation as ' + JSON.stringify(short(issue.opposite, [], 50));
  if (issue.code === 'number') return names(issue.missing) + ' became ' + names(issue.unexpected);
  if (issue.code === 'type') return 'expected ' + issue.sourceType + ', found ' + issue.targetType;
  return 'the key appears twice, the text on line ' + issue.firstLine + ' is lost';
}

// The part of a long text that has the variable.
function short(text, words, width = 90) {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= width) return line;
  const at = Math.max(0, ...words.map(word => line.indexOf(word))), from = Math.min(Math.max(0, at - 30), line.length - width);
  return (from ? '…' : '') + line.slice(from, from + width) + (from + width < line.length ? '…' : '');
}

/** The first look at a project: what is broken, with examples, and what to do next. */
export function overview({ entries, found, sources, texts, ready = 0, unread = 0 }) {
  const rows = summarize(entries), errors = found.filter(({ issue }) => broken.includes(issue.code) && issue.severity === 'error');
  const warnings = found.filter(({ issue }) => issue.severity !== 'error' && !['untranslated', 'extra', 'number', 'opposite', 'foreign'].includes(issue.code)).length;
  const foreign = found.filter(({ issue }) => issue.code === 'foreign');
  const numbers = found.filter(({ issue }) => issue.code === 'number');
  // Both texts of a pair are findings, and either can be the wrong one.
  const pairs = new Set(), opposites = found.filter(({ issue, source, label }) => {
    if (issue.code !== 'opposite') return false;
    const key = JSON.stringify([source, label, ...[issue.own, issue.opposite].sort()]);
    return !pairs.has(key) && pairs.add(key);
  });
  const open = rows.reduce((sum, row) => sum + row.untranslated, 0) + found.filter(({ issue }) => ['missing', 'blank'].includes(issue.code)).length;
  const lines = ['DizeLint · ' + count(rows.length, 'language') + ', compared with ' + (sources.length === 1 ? sources[0] : entries.length && sources.every(path => /\.(?:po|xliff?|xlf)$/i.test(path)) ? 'the original texts in ' + count(sources.length, 'file') : count(sources.length, 'original file')), ''];
  const examples = (list, most) => {
    const groups = new Map();
    for (const entry of list) {
      const key = entry.source + '\0' + entry.issue.pointer;
      groups.set(key, [...groups.get(key) ?? [], entry]);
    }
    const shown = [...groups.values()].sort((a, b) => b.length - a.length).slice(0, most);
    for (const [entry, ...others] of shown) {
      const { issue, label, source, target } = entry, own = issue.side === 'source', words = [...issue.missing ?? [], ...issue.unexpected ?? []];
      const more = new Set(others.map(other => other.label).filter(name => name !== label)).size;
      lines.push('  ' + (own ? source + ':' + issue.sourceLine : target + ':' + issue.line) + '  ' + problem(issue) + (more ? '  (this text is broken in ' + count(more, 'more language') + ')' : ''));
      const [before, after] = texts(entry), title = rows.find(row => row.label === label)?.name ?? label, width = Math.max(8, title.length);
      if (before !== undefined && after !== undefined) lines.push('    ' + 'original'.padEnd(width) + '  ' + short(before, words), '    ' + title.padEnd(width) + '  ' + short(after, words));
      lines.push('');
    }
    const rest = list.length - shown.reduce((sum, group) => sum + group.length, 0);
    if (rest) lines.push('  … and ' + rest.toLocaleString('en') + ' more', '');
  };
  if (unread) lines.push(count(unread, 'file') + ' could not be read, see the end.' + (errors.length ? '' : ' The other translations have every variable and message in place.'), ...(errors.length ? [''] : []));
  if (!errors.length) lines.push(...(unread ? [] : ['No broken translations. Every variable and message is in place.']));
  else {
    lines.push(count(errors.length, 'broken translation') + '. The app may show a wrong text or an error there.', '');
    examples(errors, 3);
  }
  if (numbers.length) {
    if (!errors.length) lines.push('');
    lines.push(count(numbers.length, 'translation gives', 'translations give') + ' another number than the original.', '');
    examples(numbers, 2);
  }
  if (opposites.length) {
    if (!errors.length && !numbers.length) lines.push('');
    lines.push(count(opposites.length, 'pair') + ' of opposites ' + (opposites.length === 1 ? 'has' : 'have') + ' the same translation.', '');
    examples(opposites, 2);
  }
  if (foreign.length) {
    if (!errors.length && !numbers.length && !opposites.length) lines.push('');
    lines.push(count(foreign.length, 'translation has', 'translations have') + ' words of another language.', '');
    examples(foreign, 2);
  }
  if (warnings) lines.push(count(warnings, 'smaller thing') + ' to look at, such as lost tags, broken links or plural forms.');
  if (open) lines.push(count(open, 'text is', 'texts are') + ' not translated yet.' + (ready ? ' The project has a translation for ' + ready.toLocaleString('en') + ' of them in another place.' : ''));
  const steps = [
    errors.length && [COMMAND + ' --only ' + broken.join(','), 'list every broken translation'],
    numbers.length && [COMMAND + ' --only number', 'list every number that differs'],
    opposites.length && [COMMAND + ' --only opposite', 'list all opposites with the same translation'],
    foreign.length && [COMMAND + ' --only foreign', 'list all translations with words of another language'],
    errors.some(({ issue }) => issue.suggestion !== undefined) && [COMMAND + ' --fix', 'correct renamed variables in the files'],
    ready && [COMMAND + ' fill', 'use these translations for the same text'],
    open && [COMMAND + ' export', 'write the untranslated texts to an Excel file per language'],
    [COMMAND + ' --only outdated', 'find translations that are older than their original text'],
    [COMMAND + ' init', 'check every pull request on GitHub'],
    [PAGE, 'correct the texts in the browser']
  ].filter(Boolean), width = Math.max(...steps.map(([command]) => command.length));
  return [...lines, '', 'Next', ...steps.map(([command, what]) => '  ' + command.padEnd(width) + '  ' + what)].join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Findings as a file for "baseline", one per line and without anything that changes when a line moves. */
export function toBaseline(reports) {
  const kept = ['code', 'pointer', 'side', 'detail', 'sourceType', 'targetType', 'syntax', 'missing', 'unexpected', 'after'];
  const blocks = reports.filter(report => report.issues.length).map(({ source, target, locale, issues }) =>
    '  ' + JSON.stringify({ source, target, locale }).slice(0, -1) + ',"issues":[\n' + issues.map(issue => '    ' + JSON.stringify(issue, kept)).join(',\n') + '\n  ]}');
  return blocks.length ? '[\n' + blocks.join(',\n') + '\n]\n' : '[]\n';
}

/** Where "init" writes the workflow. Another workflow can have the usual name already. */
export function workflowPath() {
  const paths = ['translations', 'dizelint'].map(name => '.github/workflows/' + name + '.yml');
  return paths.find(path => existsSync(path) && /dizelint/i.test(readFileSync(path, 'utf8'))) ?? paths.find(path => !existsSync(path)) ?? paths[1];
}
export const workflow = `name: Translations
on: pull_request
permissions:
  contents: read
jobs:
  translations:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      # Reads dizelint.config.json. See https://github.com/orxanmammadov/dizelint
      - uses: orxanmammadov/dizelint@v0
`;

/** The hosts of this repository, as in ["github.com"]. */
function hosts(remotes) { return remotes.map(url => /^(?:\w+:\/\/)?(?:[^@/]*@)?([^:/]+)/.exec(url)?.[1] ?? ''); }

/** Is this a project on GitLab? */
export function usesGitLab() {
  let config = '';
  try { config = readFileSync('.git/config', 'utf8'); } catch { /* unknown */ }
  return existsSync('.gitlab-ci.yml') || hosts([...config.matchAll(/^\s*url\s*=\s*(.+)$/gm)].map(([, url]) => url)).some(host => host.includes('gitlab'));
}

/** Can GitHub run a workflow from this folder? Returns false for other hosts and fails below the root of a repository. */
export function usesGitHub() {
  for (let folder = resolve('.'); ; folder = dirname(folder)) {
    if (existsSync(resolve(folder, '.git'))) {
      if (folder !== resolve('.')) throw new Error('Run "init" in the main folder of the repository, ' + folder);
      let config = '';
      // ".git" is a file in a worktree.
      try { config = readFileSync(resolve(folder, '.git/config'), 'utf8'); } catch { /* unknown */ }
      const remotes = [...config.matchAll(/^\s*url\s*=\s*(.+)$/gm)].map(([, url]) => url);
      return !remotes.length || remotes.some(url => url.includes('github'));
    }
    if (dirname(folder) === folder) return true;
  }
}

/** What "init" tells at the end. */
export function setupReport({ folders, code, known, written, github, place, job }) {
  const width = Math.max(...written.map(file => file.length));
  const about = { 'dizelint.config.json': 'the settings, for ' + folders.join(', ') + (code ? ' and the code in ' + code.join(', ') : ''), 'dizelint.baseline.json': count(known, 'problem') + ' that you already have, so only new ones are reported', [place]: 'checks every pull request' };
  return ['DizeLint is set up. New files:', '', ...written.map(file => '  ' + file.padEnd(width) + '  ' + about[file]), '',
    ...github && !written.includes(place) ? [place + ' was there before and stays as it is.'] : [],
    ...job ? ['To check every merge request, add this to .gitlab-ci.yml:', '', job.replace(/^/gm, '  '), ''] : github ? [] : ['This project is not on GitHub, so there is no workflow. Run "dizelint" in your own checks.'],
    'Missing translations do not fail the check, only broken ones do.',
    'Commit these files to start. If a finding is wrong, "' + COMMAND + ' accept" adds it to the known ones.'].join('\n');
}
