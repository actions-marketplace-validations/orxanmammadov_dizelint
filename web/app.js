import { check, countMessages, emptyCatalog, formatOf, holdsCatalog, localeOf, readPair, rules, syntaxes } from '../lib/check.js';
import { applySuggestion, ManualEdit, pluralOutline, removeExtra, write } from '../lib/write.js';
import { simpleTokens, usesIcu } from '../lib/tokens.js';
import { absentFile, isCatalogPath, hasOriginals, languagesIn, pairCatalogs, progress } from '../lib/pairs.js';
import { question, readAnswer } from '../lib/meaning.js';
import { differentVersions, followSource, outdated, suspects, unchangedSince, wordDiff } from '../lib/outdated.js';
import { changesOf, describeProblems, earlierPath, fileAt, GitHubError, linkTo, openRepository, parseRepository } from '../lib/github.js';
import { reusable } from '../lib/reuse.js';
import { applyRows, fromSheet, labelOf, rowsFor, toSheet } from '../lib/exchange.js';
import { ownPairs } from '../lib/originals.js';
import { decode, encode } from '../lib/encoding.js';
import { fixAll } from '../lib/fix.js';
import { findUnused, mostUnused } from '../lib/unused.js';
import { catalogOf, indexHardcoded } from '../lib/hardcoded.js';
import { correct } from '../lib/rewrite.js';
import { indexCode, isCode, isSkipped, keeping, readSources } from '../lib/usage.js';
import { parseConfig } from '../lib/config.js';
import { zip } from '../lib/zip.js';
import { icon } from './ui.js';
import turkish from './tr.json';
import english from './en.json';
const messages = [JSON.parse(turkish), JSON.parse(english)];
import en from '../examples/en.json';
import tr from '../examples/tr.json';
import az from '../examples/az.json';

const $ = id => document.getElementById(id);
const html = (id, content) => { $(id).innerHTML = content; };
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const stored = value => { try { return value === undefined ? localStorage.getItem('dizelint-language') : localStorage.setItem('dizelint-language', value); } catch { /* storage is off */ } };
let lang = Number(stored() ?? (/^tr(?:-|$)/i.test(navigator.language) ? 0 : 1)) ? 1 : 0;
const t = key => messages[lang][key];
const entry = (name, text, absent = false, encoding = 'utf-8') => ({ name, text, saved: text, undone: [], absent, encoding });
function samples() {
  const source = entry('en.json', en);
  return [{ source, target: entry('tr.json', tr), locale: 'tr' }, { source, target: entry('az.json', az), locale: 'az' }];
}
// Every pair has a source, a target and its latest result. "files" is the pair on screen.
let pairs = samples(), files = pairs[0], folder = null;
const optionsFor = ({ source, target, locale, sourceLocale }) => ({ syntax, format: formatOf(source.name), targetFormat: formatOf(target.name),
  sourceLocale: localeOf(sourceLocale ?? source.name), locale: localeOf(locale ?? target.name) });
const blank = name => emptyCatalog[formatOf(name)] + '\n';
const extension = name => /\.\w+$/.exec(name)?.[0] ?? '.json';
// Pasted text has no file name, so its first characters decide.
function typeOf(text, name) {
  if (/^\uFEFF?\s*<\?php/.test(text)) return '.php';
  if (/^\uFEFF?\s*<(?:\?xml|!--|resources)/.test(text)) return '.xml';
  if (/^\uFEFF?\s*\{/.test(text)) return formatOf(name) === 'arb' ? '.arb' : '.json';
  if (/^\uFEFF?(?:\s|\/\*[\s\S]*?\*\/|\/\/.*)*(?:"(?:[^"\\]|\\[\s\S])*"|\w+)\s*=\s*"(?:[^"\\]|\\[\s\S])*"\s*;/.test(text)) return '.strings';
  if (/^\uFEFF?\s*(?:\/[/*]|(?:import|export|const|let|var|module|exports)\b|['"]use strict)/.test(text)) return formatOf(name) === 'js' ? extension(name) : '.ts';
  if (/^(?!\s)[^\n]+:(?:\s|$)/m.test(text)) return formatOf(name) === 'yaml' ? extension(name) : '.yml';
  return extension(name);
}
// The page starts with an introduction. "working" shows the files.
let working = false;
let result, data, active, filtered, sample = true, syntax = 'auto', timer, run = 0;
const changedFiles = () => [...new Set(pairs.map(pair => pair.target))].filter(file => file.text !== file.saved);
const dirty = () => changedFiles().length > 0;
const suggested = pair => pair.result.issues.filter(issue => issue.suggestion !== undefined).length;
// Broken texts matter more than the ones nobody translated yet.
const isMissing = issue => ['missing', 'blank'].includes(issue.code);
const isBroken = issue => issue.severity === 'error' && !isMissing(issue);
const rank = issue => isBroken(issue) ? 0 : isMissing(issue) ? 1 : 2;
const wait = () => new Promise(resolve => setTimeout(resolve));
const name = issue => issue.path.length === 1 ? String(issue.path[0]) || '""' : issue.path.map(k => String(k).replaceAll('\\','\\\\').replaceAll('.', '\\.')).join('.') || '""';
const plain = node => !node?.items || node.type === 'composed' ? node?.value : node.type === 'array' ? [...node.items.values()].map(plain)
  : Object.fromEntries([...node.items].map(([key, child]) => [key, plain(child)]));
const nodeIn = (node, path) => path.reduce((parent, key) => parent?.items?.get(key), node);
function from(side, issue) {
  if (side === 'source' && issue.sourcePath) {
    const message = nodeIn(data.source, issue.sourcePath);
    // Show a plural form as the source writes it. Without such a form, show the finished sentence.
    const form = message?.type === 'composed' && (nodeIn(data.source, issue.path) ?? nodeIn(data.source, [...issue.path.slice(0, -1), 'other']));
    return plain(form || message);
  }
  return plain(nodeIn(data[side], issue.path));
}
// One message can have both a variable and a tag problem.
const id = issue => issue && issue.code + issue.pointer;
const display = value => typeof value === 'string' ? value : JSON.stringify(value);

function toast(message) {
  $('toast').textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => { $('toast').textContent = ''; }, 3200);
}

function button(id, symbol, title) {
  $(id).title = title;
  $(id).setAttribute('aria-label', title);
  html(id, icon(symbol));
}

function open(title, content) {
  $('modalTitle').textContent = title;
  html('body', content);
  $('modal').showModal();
}

const encodeFile = ({ text, encoding }) => { const data = encode(text, encoding); return typeof data === 'string' ? new TextEncoder().encode(data) : data; };
// Keep the folders, so the files can be copied over the project.
function downloadFiles(list, name) {
  const inside = path => path.split(/[\\/]/).filter(part => part && part !== '.' && part !== '..').join('/');
  download(name, new Blob(zip(list.map(file => [inside(file.name), new Uint8Array(encodeFile(file))]))));
}
function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function analyse(pair) {
  try {
    pair.result = check(pair.source.text, pair.target.text, optionsFor(pair));
    if (pair.past) pair.result.issues.push(...stillOutdated(pair));
    pair.error = null;
  } catch (error) {
    // An unreadable translation still counts as work to do.
    const checked = error.side === 'target' ? countMessages(pair.source.text, formatOf(pair.source.name)) : 0;
    pair.result = { checked, issues: [] };
    pair.error = error;
  }
}

// Texts that were edited since the history was read are up to date.
function stillOutdated(pair) {
  const [source, target] = readPair(pair.source.text, pair.target.text, optionsFor(pair));
  return pair.past.found.flatMap(({ path, node, current, before, since }) => {
    const own = nodeIn(target, path);
    if (folder?.same?.has(JSON.stringify([before, current.value]))) return [];
    return own?.value === node.value ? [outdated(path, own, { ...current, line: nodeIn(source, path)?.line ?? current.line }, before, since)] : [];
  });
}

// Line numbers move for every language in the same file.
const analyseShared = () => pairs.filter(pair => pair.target === files.target).forEach(analyse);

// Large projects take seconds. Let the page breathe, and stop when a newer run starts.
async function analyseAll(list) {
  const id = ++run;
  let last = performance.now();
  for (const [i, pair] of list.entries()) {
    analyse(pair);
    if (performance.now() - last < 60) continue;
    toast(t('checking') + ' ' + (i + 1) + ' / ' + list.length);
    await wait();
    if (id !== run) return false;
    last = performance.now();
  }
  return true;
}

function show(list) {
  pairs = list;
  files = pairs.find(pair => pair.error || pair.result.issues.some(isBroken)) ?? pairs.find(pair => pair.result.issues.length) ?? pairs[0];
  sample = false;
  working = true;
  resetFilters();
  render();
  scrollTo(0, 0);
}

// A string catalog has all languages of an app in one file.
const sizeLimit = name => hasOriginals(name) ? 25000000 : 5000000;

function load(side, text, filename, typed, encoding) {
  if (new Blob([text]).size > sizeLimit(filename ?? files[side].name)) throw new Error(t('limit'));
  // Text typed for one file of a project stays in that project.
  if (typed && !sample && pairs.length > 1) {
    const { name } = files[side];
    readPair(blank(name), text, { format: formatOf(name) });
    const shared = files.source === files.target;
    if (side === 'target' || shared) remember();
    files[side].text = text;
    if (side === 'source' && !shared) files.source.saved = text;
    analyseAll(pairs.filter(pair => pair[side] === files[side])).then(done => done && render());
    return true;
  }
  if (typed) filename = side + typeOf(text, files[side].name);
  if (!isCatalogPath(filename) && !/\.xml$/i.test(filename)) throw new Error(t('fileTypes'));
  readPair(blank(filename), text, { format: formatOf(filename) });
  if ((side === 'target' || pairs.length > 1) && dirty() && !confirm(t('discard'))) return false;
  const pair = { source: files.source, target: files.target, [side]: entry(filename, text, false, encoding) };
  run++;
  analyse(pair);
  folder = null;
  show([pair]);
  return true;
}

// Read only the files that belong to a pair. "found" maps paths to File objects.
async function openMany(found, language, repository) {
  try {
    let paths = [...found.keys()].filter(path => isCatalogPath(path) && !/(?:^|\/)(?:node_modules|\.[^/]*)\//.test(path));
    // Test data of a repository is broken on purpose.
    const real = repository && !repository.folder ? paths.filter(path => !/(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures?|spec|e2e|dist|vendor|Pods|Carthage)\//i.test(path)) : [];
    if (real.length) paths = real;
    const languages = language ? [language] : languagesIn(paths);
    toast(t('checking') + '…');
    const entries = new Map();
    async function read(path) {
      if (entries.has(path)) return entries.get(path);
      const file = found.get(path);
      if (file.size > sizeLimit(path)) throw new Error(path + ' · ' + t('limit'));
      const data = await file.arrayBuffer();
      let read;
      try { read = decode(data, formatOf(path)); }
      catch { throw new Error(path + ' · ' + t('error')); }
      entries.set(path, entry(path, read.text, false, read.encoding));
      return entries.get(path);
    }
    const list = [], holds = new Map();
    // A folder of a project has code too, such as "en/index.js".
    async function catalog(path) {
      const file = await read(path);
      if (!holds.has(path)) holds.set(path, holdsCatalog(file.text, formatOf(path)));
      return holds.get(path) ? file : null;
    }
    const catalogs = paths.filter(hasOriginals);
    await prepare(catalogs.map(path => () => read(path)), repository);
    const own = ownPairs(await Promise.all(catalogs.map(async path => [path, (await read(path)).text])), languages[0]);
    for (const { source, target, locale, sourceLocale } of own.pairs) list.push({ source: await read(source), target: await read(target), locale, sourceLocale });
    if (!list.length && own.skipped.length) throw new Error(own.skipped[0].join(' · '));
    let source;
    for (source of languages) {
      const matched = pairCatalogs(paths, source).pairs;
      await prepare([...new Set(matched.flatMap(pair => pair.absent ? [pair.source] : [pair.source, pair.target]))].map(path => () => read(path)), repository);
      for (const { source: from, target, locale, sourceLocale, absent } of matched) {
        const pair = { source: await catalog(from), target: absent ? entry(target, blank(target), true) : await catalog(target), locale, sourceLocale };
        if (pair.source && pair.target) list.push(pair);
      }
      if (list.length) break;
    }
    if (!list.length) throw new Error(t('noPairs'));
    if (dirty() && !confirm(t('discard'))) { toast(''); return render(); }
    if (!await analyseAll(list)) return;
    const used = paths.filter(path => formatOf(path) !== 'js' || holds.get(path));
    folder = { found, source, languages: languagesIn(used), repository };
    show(list);
    if (repository) $('repository').hidden = false;
    // The address of the page then leads back to this project.
    try { history.replaceState(null, '', repository ? '#' + repository.owner + '/' + repository.name + (repository.folder ? '/tree/' + repository.branch + '/' + repository.folder : '') : location.pathname + location.search); } catch { /* not allowed here */ }
    toast('');
    return true;
  } catch (error) { toast(error instanceof GitHubError ? explain(error) : error.message); }
}

function explain({ code, detail }) {
  return t('github_' + code) + (code === 'limit' && detail ? ' ' + detail.toLocaleTimeString(lang ? 'en' : 'tr', { hour: '2-digit', minute: '2-digit' }) : '');
}

// Files from GitHub arrive one by one, so ask for several at a time.
async function prepare(tasks, repository) {
  if (repository && tasks.length > 1500) throw new GitHubError('large');
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: repository ? 12 : 1 }, async () => {
    while (next < tasks.length) {
      await tasks[next++]();
      if (repository) toast(t('downloading') + ' ' + ++done + ' / ' + tasks.length);
    }
  }));
}

async function openGitHub(address) {
  const wanted = parseRepository(address);
  if (!wanted) { toast(t('github_address')); return false; }
  toast(t('checking') + '…');
  try {
    const { files: found, ...repository } = await openRepository(wanted);
    return await openMany(found, undefined, repository);
  } catch (error) { toast(error instanceof GitHubError ? explain(error) : error.message); return false; }
}

const examples = ['excalidraw/excalidraw', 'louislam/uptime-kuma', 'TeamNewPipe/NewPipe'];
async function openAddress(address) {
  $('address').value = address;
  $('go').disabled = true;
  $('openError').textContent = '';
  const opened = await openGitHub(address);
  $('go').disabled = false;
  if (opened) return;
  $('openError').textContent = $('toast').textContent;
  toast('');
}

function openExample() {
  if (dirty() && !confirm(t('discard'))) return;
  run++;
  pairs = samples(); files = pairs[0]; folder = null; syntax = 'auto';
  working = true;
  sample = true;
  resetFilters();
  render();
  scrollTo(0, 0);
}

// Two files, or two texts from the clipboard.
function askTwo(first) {
  const slots = { source: null, target: first ?? null };
  open(t('two'), '<p>' + t('twoText') + '</p>' + ['source', 'target'].map(side => '<div class="slot" id="slot-' + side + '"><div class="row"><label class="label" for="text-' + side + '">' + t(side) + '</label><span class="soft" id="name-' + side + '"></span><div class="spacer"></div>' +
    '<button class="border" id="pick-' + side + '">' + t('change') + '</button><input type="file" hidden id="input-' + side + '"></div><textarea id="text-' + side + '" spellcheck="false" placeholder="' + t('orPaste') + '"></textarea></div>').join('') +
    '<p role="alert" id="invalid"></p><div class="row"><div class="spacer"></div><button class="primary" id="compare">' + t('compare') + '</button></div>');
  async function take(side, file) {
    if (!file) return;
    if (hasOriginals(file.name)) { if (await openMany(new Map([[file.name, file]]))) $('modal').close(); else $('invalid').textContent = $('toast').textContent; return; }
    try {
      if (file.size > sizeLimit(file.name)) throw new Error(t('limit'));
      if (!isCatalogPath(file.name) && !/\.xml$/i.test(file.name)) throw new Error(t('fileTypes'));
      const { text, encoding } = decode(await file.arrayBuffer(), formatOf(file.name));
      slots[side] = { name: file.name, encoding };
      $('text-' + side).value = text;
      // A text area changes line breaks, so keep the file as it was.
      slots[side].text = text; slots[side].shown = $('text-' + side).value;
      $('name-' + side).textContent = file.name;
      $('invalid').textContent = '';
    } catch (error) { $('invalid').textContent = error.message; }
  }
  for (const side of ['source', 'target']) {
    $('pick-' + side).onclick = () => $('input-' + side).click();
    $('input-' + side).onchange = event => take(side, event.target.files[0]);
    $('slot-' + side).ondrop = event => { event.preventDefault(); event.stopPropagation(); take(side, event.dataTransfer.files[0]); };
  }
  if (first) take('target', first);
  $('compare').onclick = () => {
    let side;
    try {
      const pair = {};
      for (side of ['source', 'target']) {
        const typed = $('text-' + side).value, slot = slots[side]?.text !== undefined ? slots[side] : null;
        if (!typed.trim()) { $('text-' + side).focus(); throw new Error(t('twoEmpty')); }
        const name = slot?.name ?? side + typeOf(typed, 'x.json'), text = slot && slot.shown === typed ? slot.text : typed;
        readPair(blank(name), text, { format: formatOf(name) });
        pair[side] = entry(name, text, false, slot?.encoding);
      }
      if (dirty() && !confirm(t('discard'))) return;
      run++;
      analyse(pair);
      folder = null;
      $('modal').close();
      show([pair]);
    } catch (error) { $('invalid').textContent = (error.line ? t(side) + ' · ' + t('validate') + ' ' : '') + error.message; }
  };
}

function tellMaintainers() {
  const { repository } = folder;
  const problems = describeProblems(repository, pairs.filter(pair => !pair.target.absent).map(pair => {
    // Links need the line numbers of the published file, not of an edited one.
    let issues = [];
    try { issues = check(pair.source.text, pair.target.saved, optionsFor(pair)).issues; } catch { /* shown on the page */ }
    return { path: pair.target.name, sourcePath: pair.source.name, locale: pair.locale, issues };
  }));
  if (!problems.count) return toast(t('github_clean'));
  open(t('tell') + ' · ' + problems.count, '<p>' + t('tell_about') + '</p><textarea id="raw" readonly></textarea><div class="row"><a href="' +
    esc(linkTo(repository) + '/issues') + '" target="_blank" rel="noopener noreferrer">' + t('tell_issues') + '</a><div class="spacer"></div><button class="primary" id="copy">' + t('copy') + '</button></div>');
  $('raw').value = '# ' + problems.title + '\n\n' + problems.text;
  $('copy').onclick = async () => {
    $('raw').select();
    try { await navigator.clipboard.writeText($('raw').value); } catch { document.execCommand('copy'); }
    $('copy').textContent = t('copied');
  };
}

// Take everything from the event before the first await, the browser clears it afterwards.
// Chrome refuses to read folder entries on a page opened from disk, but its newer handles work.
async function dropped(transfer) {
  const first = transfer.files[0];
  const items = [...transfer.items].filter(item => item.kind === 'file');
  const modern = items.length > 0 && items.every(item => item.getAsFileSystemHandle);
  const pending = items.map(item => modern ? item.getAsFileSystemHandle() : item.webkitGetAsEntry?.());
  const found = new Map();
  const skip = name => name === 'node_modules' || name.startsWith('.');
  async function visitHandle(handle, path) {
    if (handle.kind === 'file') { if (isCatalogPath(path) || isCode(path)) found.set(path, await handle.getFile()); }
    else if (!skip(handle.name)) for await (const child of handle.values()) await visitHandle(child, path + '/' + child.name);
  }
  async function visitEntry(item, path) {
    if (item.isFile) { if (isCatalogPath(path) || isCode(path)) found.set(path, await new Promise((resolve, reject) => item.file(resolve, reject))); }
    else if (!skip(item.name)) {
      const reader = item.createReader();
      for (;;) {
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await visitEntry(child, path + '/' + child.name);
      }
    }
  }
  try {
    const roots = (await Promise.all(pending)).filter(Boolean);
    if (roots.length < 2 && (!roots[0] || roots[0].isFile || roots[0].kind === 'file')) return { one: first };
    for (const root of roots) await (modern ? visitHandle : visitEntry)(root, root.name);
  } catch { throw new Error(t('dropFailed')); }
  return { found };
}

function languageName(code) {
  try { return new Intl.DisplayNames([lang ? 'en' : 'tr'], { type: 'language' }).of(code.replaceAll('_', '-')); } catch { return code; }
}

function renderLanguages() {
  $('languages').hidden = !folder && pairs.length < 2;
  $('fileSelect').hidden = $('tell').hidden = $('repository').hidden = true;
  if ($('languages').hidden) return;
  const groups = new Map();
  for (const pair of pairs) {
    if (!groups.has(pair.locale)) groups.set(pair.locale, { ready: 0, checked: 0, broken: 0, missing: 0, copies: 0, old: 0, numbers: 0, others: 0, unreadable: false, changed: false });
    const group = groups.get(pair.locale), { ready, checked } = progress(pair.result);
    if (!pair.error) group.ready += ready;
    group.checked += checked;
    group.broken += pair.result.issues.filter(isBroken).length;
    group.missing += pair.result.issues.filter(isMissing).length;
    group.copies += pair.result.issues.filter(i => i.code === 'untranslated').length;
    group.old += pair.result.issues.filter(i => i.code === 'outdated').length;
    group.numbers += pair.result.issues.filter(i => i.code === 'number').length;
    group.others += pair.result.issues.filter(i => ['tag', 'plural', 'opposite', 'foreign', 'link'].includes(i.code)).length;
    group.unreadable ||= !!pair.error;
    group.changed ||= pair.target.text !== pair.target.saved;
  }
  // Round down, so 100 means that nothing is left.
  const cards = [...groups].map(([code, group]) => ({ code, name: languageName(code), ...group,
    percent: group.checked ? Math.floor(group.ready / group.checked * 100) : group.unreadable ? 0 : 100 }))
    .sort((a, b) => a.name.localeCompare(b.name, lang ? 'en' : 'tr'));
  $('languagesTitle').textContent = t('languages');
  $('languagesCount').textContent = cards.length;
  const repository = folder?.repository;
  $('repository').hidden = !repository;
  if (repository) {
    $('repository').textContent = repository.owner + '/' + repository.name;
    $('repository').href = linkTo(repository);
  }
  html('cards', cards.map(card => '<button class="card' + (card.percent === 100 && !card.unreadable ? ' full' : '') +
    '" data-code="' + esc(card.code) + '" aria-pressed="' + (card.code === files.locale) + '">' +
    '<span class="card-top"><strong>' + esc(card.name) + '</strong>' + (card.changed ? '<i title="' + t('changed') + '" aria-label="' + t('changed') + '"></i>' : '') +
    '<b>' + card.percent + '%</b></span><span class="bar-track"><span style="width:' + card.percent + '%"></span></span>' +
    '<small>' + esc(card.code) + ' · ' + (card.unreadable ? t('unreadable') : card.broken || card.missing || card.old || card.numbers ?
      [card.broken && '<b class="broken">' + card.broken + ' ' + t('broken') + '</b>', card.missing && card.missing + ' ' + t('missingShort'), card.numbers && card.numbers + ' ' + t('numberShort'), card.old && card.old + ' ' + t('oldShort')].filter(Boolean).join(' · ') : card.copies ? card.copies + ' ' + t('copies') : card.others ? card.others + ' ' + t('warnings') : t('ready')) + '</small></button>').join(''));
  const own = pairs.filter(pair => pair.locale === files.locale);
  $('fileSelect').hidden = own.length < 2;
  $('fileSelect').setAttribute('aria-label', t('file'));
  html('fileSelect', own.map(pair => '<option value="' + pairs.indexOf(pair) + '">' + esc(pair.target.name) + ' · ' +
    (pair.error ? t('unreadable') : pair.target.absent ? t('newFile') : pair.result.issues.length) + '</option>').join(''));
  $('tell').hidden = !repository;
  html('tell', t('tell'));
  renderPast();
  renderCode();
  $('fileSelect').value = pairs.indexOf(files);
  $('sourceLanguage').hidden = !folder;
  if (folder) {
    $('sourceLabel').textContent = t('sourceLanguage');
    html('sourceSelect', folder.languages.map(code => '<option value="' + esc(code) + '">' + esc(languageName(code)) + '</option>').join(''));
    $('sourceSelect').value = folder.source;
  }
}

function view(pair) {
  files = pair;
  resetFilters();
  render();
}

function rawEditor(side, at) {
  const file = files[side];
  open(t(side) + ' · ' + file.name,
    '<textarea aria-label="' + t('paste') + '" id="raw" spellcheck="false"></textarea><p role="alert" id="invalid"></p>' +
    '<div class="row"><button id="browse" class="border">' + t('change') + '</button>' +
    '<div class="spacer"></div><button class="primary" id="use">' + t('load') + '</button></div>');
  $('raw').value = file.text;
  $('raw').focus();
  if (at) {
    // Show the line of the finding.
    const start = file.text.split('\n').slice(0, at - 1).join('\n').length + (at > 1);
    const end = file.text.indexOf('\n', start);
    $('raw').setSelectionRange(start, end < 0 ? file.text.length : end);
    $('raw').scrollTop = Math.max(0, at - 4) * parseFloat(getComputedStyle($('raw')).lineHeight);
  } else $('raw').select();
  $('browse').onclick = () => $(side + 'File').click();
  $('use').onclick = () => {
    try {
      if (load(side, $('raw').value, file.name, true)) $('modal').close();
    } catch (e) { $('invalid').textContent = t('validate') + ' ' + e.message; }
  };
}

function fileBox(side) {
  const file = files[side];
  html(side, '<div class="file-info"><div class="label">' + t(side) + '</div><strong dir="auto">' + esc(file.name) + '</strong></div>' +
    '<button class="square" id="' + side + 'Paste"></button>' +
    '<button class="border" id="' + side + 'Pick">' + t('change') + '</button>' +
    '<input type="file" accept=".json,.arb,.js,.mjs,.cjs,.ts,.mts,.cts,.php,.yml,.yaml,.xml,.strings,.stringsdict,.xcstrings,.po,.xlf,.xliff,.properties,.resx" multiple hidden id="' + side + 'File">');
  button(side + 'Paste', 'edit', t('paste') + ' · ' + t(side));
  $(side + 'Paste').onclick = () => rawEditor(side);
  $(side + 'Pick').onclick = () => $(side + 'File').click();
  async function upload(f) {
    if (!f) return;
    try {
      if (hasOriginals(f.name)) {
        if (await openMany(new Map([[f.name, f]])) && $('modal').open) $('modal').close();
        return;
      }
      if (f.size > 5000000) throw new Error(t('limit'));
      const { text, encoding } = decode(await f.arrayBuffer(), formatOf(f.name));
      if (load(side, text, f.name, false, encoding) && $('modal').open) $('modal').close();
    } catch (e) {
      const error = t('error') + ' ' + e.message;
      if ($('modal').open && $('invalid')) $('invalid').textContent = error;
      else toast(error);
    }
  }
  $(side + 'File').onchange = event => pick(event.target.files, upload);
  $(side).ondragover = e => { e.preventDefault(); $(side).classList.add('drop'); };
  $(side).ondragleave = () => $(side).classList.remove('drop');
  $(side).ondrop = e => {
    e.preventDefault();
    $(side).classList.remove('drop');
    e.stopPropagation();
    dropped(e.dataTransfer).then(({ one, found }) => found ? openMany(found) : upload(one), error => toast(error.message));
  };
}

function pick(list, one) {
  if (list.length < 2) return one(list[0]);
  if ($('modal').open) $('modal').close();
  openMany(new Map([...list].map(file => [file.webkitRelativePath || file.name, file])));
}

function resetFilters() {
  $('search').value = '';
  $('filter').value = 'all';
  active = null;
  $('list').scrollTop = 0;
}

// What the page finds, shown with texts instead of words about texts.
function renderStart() {
  for (const id of ['startTitle', 'startText', 'addressLabel', 'go', 'ownText', 'folder', 'two', 'showsTitle', 'example', 'useTitle']) $(id).textContent = t(id);
  html('tries', '<span>' + t('tryOne') + '</span>' + examples.map(name => '<button type="button" class="textlink" data-name="' + name + '">' + name + '</button>').join(''));
  for (const example of $('tries').querySelectorAll('button')) example.onclick = () => openAddress(example.dataset.name);
  const texts = {
    broken: ['Your flight to <mark class="source">{city}</mark> is confirmed.', '<mark class="target">{şehir}</mark> uçuşun onaylandı.'],
    old: ['Delete all events? <mark class="source">This is permanent.</mark>', 'Tüm olaylar silinsin mi?'],
    gone: ['Download receipt', '<em>' + t('nothingThere') + '</em>']
  };
  html('shows', Object.entries(texts).map(([kind, [from, to]]) => '<article><h3>' + t('show_' + kind) + '</h3><dl><dt>' + t('english') + '</dt><dd>' + from + '</dd><dt>' + t('turkish') + '</dt><dd>' + to + '</dd></dl><p>' + t('show_' + kind + '_text') + '</p></article>').join(''));
  html('facts', ['formats', 'local', 'free'].map(key => '<div><h3>' + t('fact_' + key) + '</h3><p>' + t('fact_' + key + '_text') + '</p></div>').join(''));
  const ways = { cli: ['npx dizelint', 'https://www.npmjs.com/package/dizelint'], action: ['npx dizelint init', 'https://github.com/marketplace/actions/dizelint-locale-review'] };
  html('use', Object.entries(ways).map(([kind, [command, address]]) => '<article><h3>' + t('use_' + kind) + '</h3><p>' + t('use_' + kind + '_text') + '</p><div class="command"><code>' + command + '</code><button class="border" data-command="' + command + '">' + t('copyCommand') + '</button></div><a target="_blank" rel="noopener noreferrer" href="' + address + '">' + t('use_' + kind + '_link') + '</a></article>').join(''));
  for (const button of $('use').querySelectorAll('button')) button.onclick = async () => {
    try { await navigator.clipboard.writeText(button.dataset.command); toast(t('copied')); }
    catch { getSelection().selectAllChildren(button.previousElementSibling); }
  };
  $('resume').hidden = sample && !dirty();
  $('resume').textContent = t('resume');
}

function render() {
  document.documentElement.lang = lang ? 'en' : 'tr';
  for (const id of ['help', 'privacy', 'heading', 'another', 'more', 'projectLink']) $(id).textContent = t(id);
  $('home').title = t('home');
  $('lang').textContent = lang ? 'Türkçe' : 'English';
  $('licenses').textContent = 'DizeLint ' + VERSION + ' · ' + t('licenses');
  button('close', 'close', t('close'));
  $('start').hidden = working;
  $('workspace').hidden = !working;
  document.body.classList.toggle('working', working);
  renderStart();
  const repository = folder?.repository;
  const title = sample ? t('sampleTitle') : repository ? '' : folder ? files.target.name.split('/')[0] : t('twoTitle');
  $('title').textContent = title;
  $('title').hidden = !title;
  document.title = working ? (repository ? repository.owner + '/' + repository.name : title) + ' · DizeLint' : 'DizeLint · ' + t('startTitle');
  if (!working) return;
  $('sample').hidden = !sample;
  $('sample').textContent = t('sample');
  $('inputs').hidden = sample || !!folder;
  html('flow', icon('arrow', 20));
  for (const side of ['source','target']) fileBox(side);
  if (!files.result) pairs.forEach(analyse);
  const waiting = changedFiles().length, suggestions = pairs.reduce((sum, pair) => sum + suggested(pair), 0);
  $('download').textContent = waiting > 1 ? t('downloadAll') + ' (' + waiting + ')' : t('download');
  $('download').disabled = !waiting;
  $('download').title = waiting ? '' : t('downloadNothing');
  renderLanguages();
  result = files.result;
  if (!files.error) {
    const [source, target] = readPair(files.source.text, files.target.text, optionsFor(files));
    data = { source, target };
  }
  const errors = result.issues.filter(isBroken).length;
  const absent = result.issues.filter(isMissing).length;
  const warns = result.issues.length - errors - absent;
  html('summary', '<strong>' + esc(targetName()) + '</strong><span>' + result.checked + ' ' + t('keys') + '</span>' +
    (errors ? '<span class="stat err">' + errors + ' ' + t('broken') + '</span>' : '') +
    (absent ? '<span class="stat miss">' + absent + ' ' + t('missingShort') + '</span>' : '') +
    (warns ? '<span class="stat warn">' + warns + ' ' + t('warnings') + '</span>' : '') +
    '<div class="spacer"></div>' + (undoable() ? '<button id="undo" class="quiet">' + t('undo') + '</button>' : '') + (suggestions > 1 ? '<button id="applyAll" class="border">' + t('applyAll') + ' (' + suggestions + ')</button>' : ''));
  if (suggestions > 1) $('applyAll').onclick = applyAll;
  if (undoable()) $('undo').onclick = undo;
  const filter = $('filter').value;
  const available = new Set(result.issues.map(i => i.code));
  html('filter', ['all', ...rules.filter(r => available.has(r))].map(code =>
    '<option value="' + code + '">' + t(code) + '</option>').join(''));
  $('filter').setAttribute('aria-label', t('filter'));
  $('filter').value = available.has(filter) ? filter : 'all';
  $('search').placeholder = t('search');
  $('search').setAttribute('aria-label', t('search'));
  refresh();
}

const targetLocale = () => files.locale ?? localeOf(files.target.name);
const targetName = () => targetLocale() ? languageName(targetLocale()) : t('target');

function refresh() {
  const query = $('search').value.trim().toLowerCase();
  const by = $('filter').value;
  filtered = result.issues.filter(issue => (by === 'all' || issue.code === by) &&
    (!query || [name(issue), issue.pointer, display(from('source', issue)), display(from('target', issue))]
      .some(x => x?.toLowerCase().includes(query)))).sort((a, b) => rank(a) - rank(b));
  if (!filtered.some(i => id(i) === active)) active = id(filtered[0]);
  $('count').textContent = filtered.length;
  html('list', filtered.map((issue, i) =>
    '<button class="item ' + issue.code + '" data-index="' + i + '" aria-pressed="' + (id(issue) === active) + '">' +
    '<span class="text" dir="auto">' + esc(snippet(issue)) + '</span><small><b>' + t(issue.code) + '</b> <code>' + esc(name(issue)) + '</code></small></button>').join('') || '<p>' + (files.error ? t('unreadable') : result.issues.length ? t('nothing') : t('done')) + '</p>');
  detail();
}

function snippet(issue) {
  const text = from('source', issue) ?? from('target', issue);
  return text === undefined ? name(issue) : display(text).replace(/\s+/g, ' ').slice(0, 140) || name(issue);
}

function select(index) {
  if (!filtered.length) return;
  const pos = (index + filtered.length) % filtered.length;
  active = id(filtered[pos]);
  for (const row of $('list').children) row.setAttribute('aria-pressed', row.dataset.index === String(pos) ? 'true' : 'false');
  const row = $('list').children[pos];
  const list = $('list');
  if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
  if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
    list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  detail();
}

function highlight(text, marked, side) {
  if (text === undefined || !text.trim()) return '<em>' + t(text === undefined ? 'absent' : 'empty') + '</em>';
  let output = '', start = 0;
  const rest = [...(marked ?? [])];
  for (const { raw, offset } of simpleTokens(text, { objects: ['strings', 'stringsdict', 'xcstrings'].includes(formatOf(files[side].name)) })) {
    const index = rest.indexOf(raw);
    const cls = index < 0 ? '' : side;
    if (index >= 0) rest.splice(index, 1);
    output += esc(text.slice(start, offset)) + '<mark class="' + cls + '">' + esc(raw) + '</mark>';
    start = offset + raw.length;
  }
  return output + esc(text.slice(start));
}

function remember(file = files.target, together) {
  file.undone.push({ text: file.text, active, together });
  if (file.undone.length > 12) file.undone.shift();
}

// The last change of this file, or an "apply all" that did not touch it.
function undoable() {
  const file = files.target.undone.length ? files.target : pairs.find(pair => pair.target.undone.at(-1)?.together)?.target;
  return file && { file, step: file.undone.at(-1) };
}

// Undo what "apply all" did in every file that has not changed since.
function undo() {
  const { file: first, step: { together } } = undoable(), reverted = new Set([first]);
  if (together) for (const { target } of pairs) if (target.undone.at(-1)?.together === together) reverted.add(target);
  if (reverted.has(files.target)) active = files.target.undone.at(-1).active;
  for (const file of reverted) file.text = file.undone.pop().text;
  pairs.filter(pair => reverted.has(pair.target)).forEach(analyse);
  render();
  toast(t('back'));
}

// Change every translation at once. "change" returns { text, count }.
function changeAll(change, said) {
  const together = {}, changed = new Set();
  let count = 0;
  for (const pair of pairs) {
    if (pair.error || pair.target.absent) continue;
    const { source, target } = pair, fixed = change(pair, source.text, target.text, optionsFor(pair));
    if (!fixed?.count) continue;
    // Several languages can share one file.
    if (!changed.has(target)) remember(target, together);
    changed.add(target);
    target.text = fixed.text;
    count += fixed.count;
  }
  pairs.filter(pair => changed.has(pair.target)).forEach(analyse);
  render();
  toast(count ? said + ' ' + count : t('nothingChanged'));
}
const applyAll = () => changeAll((pair, ...rest) => suggested(pair) ? fixAll(...rest) : null, t('appliedAll'));

// If the code is mostly somewhere else, the list would be wrong.
function findAllUnused(trees, uses) {
  const found = trees.map(([path, node]) => findUnused(path, node, uses));
  return mostUnused(found) ? [] : found.filter(one => one.texts.length).map(({ source, texts }) => ({ file: source, issues: texts }));
}

// Compare the translations with the code of the opened folder.
async function scanCode() {
  const own = folder, { found, repository } = own, known = new Set(pairs.flatMap(pair => [pair.source.name, pair.target.name]));
  // A language that is not open, such as an empty file, is no code either.
  const place = path => path.slice(0, path.lastIndexOf('/') + 1) + '*' + path.slice(path.lastIndexOf('.')), places = new Set([...known].filter(path => localeOf(path)).map(place));
  const files = [...found].filter(([path, file]) => !known.has(path) && !(places.has(place(path)) && localeOf(path)) && isCode(path, file.size) && !path.split('/').slice(repository ? 0 : 1, -1).some(isSkipped));
  if (!files.length) return toast(t('noCode'));
  if (repository && files.length > 1500) return toast(t('codeLarge'));
  try {
    const settings = [...found.keys()].find(path => (repository ? /^dizelint\.config\.json$/ : /^(?:[^/]+\/)?dizelint\.config\.json$/).test(path));
    const text = async file => new TextDecoder().decode(await file.arrayBuffer());
    const index = indexCode(keeping(settings && parseConfig(await text(found.get(settings)), settings).keep));
    const sources = new Map(pairs.map(pair => [pair.source.name, pair.source.text])), trees = readSources(sources.keys(), path => sources.get(path)), written = indexHardcoded(catalogOf(trees));
    let last = performance.now(), done = 0;
    await prepare(files.map(([path, file]) => async () => {
      const code = await text(file);
      index.add(path, code);
      written.add(path, code);
      done++;
      if (performance.now() - last < 60) return;
      if (!repository) toast(t('checking') + ' ' + done + ' / ' + files.length);
      await wait();
      last = performance.now();
    }), repository);
    if (folder !== own) return;
    const uses = index.finish([...sources.values()]), catalog = catalogOf(trees), { texts } = written.finish(), code = new Map();
    // Read the files again that may be corrected, and keep their encoding.
    await prepare([...new Set(texts.filter(({ keys, filled }) => keys && !filled).map(({ file }) => file))].map(path => async () => {
      try { code.set(path, decode(await found.get(path).arrayBuffer())); } catch (error) { if (error instanceof GitHubError) throw error; /* another encoding */ }
    }), repository);
    if (folder !== own) return;
    const translations = pairs.flatMap(pair => {
      try { return [[pair.source.name, optionsFor(pair).locale ?? pair.target.name, readPair(pair.source.text, pair.target.text, optionsFor(pair))[1]]]; } catch { return []; }
    });
    const corrected = correct(texts.filter(({ file }) => code.has(file)), catalog, translations, path => code.get(path).text);
    own.corrected = corrected.map(({ file, text, done }) => ({ name: file, text, encoding: code.get(file).encoding, count: done.length }));
    own.code = { uses, missing: uses.undefinedKeys(trees), unfilled: uses.unfilledTexts(trees), unused: findAllUnused(trees, uses), hardcoded: texts.sort((a, b) => !a.keys - !b.keys).map(({ file, line, text, keys }) => ({ file, issues: [{ path: [text], line, keys }] })) };
    render();
    toast('');
  } catch (error) { toast(error instanceof GitHubError ? explain(error) : error.message); }
}

// Runs a few tasks at a time.
function limiter(size) {
  const waiting = [];
  let running = 0;
  return async task => {
    if (running >= size) await new Promise(resolve => waiting.push(resolve));
    else running++;
    try { return await task(); }
    finally { if (waiting.length) waiting.shift()(); else running--; }
  };
}

// Files whose history was not read yet.
const unread = () => [...new Set(pairs.filter(pair => !pair.past && !pair.error && !pair.target.absent && !/\.(?:po|xliff?|xlf)$/i.test(pair.source.name)).map(pair => pair.source))];

// Compare the source with its earlier versions to find translations that nobody updated, in every language.
async function readPast() {
  const project = folder, { repository } = project, slots = limiter(12);
  let loaded = 0, cut;
  const load = (id, path) => slots(async () => {
    const data = await fileAt(repository, id, path);
    toast(t('downloading') + ' ' + ++loaded);
    return data;
  });
  const parent = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));
  // GitHub allows few questions, so a folder with many source files is asked about once.
  const byFolder = Map.groupBy ? Map.groupBy(unread(), source => parent(source.name)) : unread().reduce((map, source) => map.set(parent(source.name), [...map.get(parent(source.name)) ?? [], source]), new Map());
  const groups = [...byFolder].flatMap(([path, sources]) => path && sources.length > 3 ? [{ path, sources, shared: true }] : sources.map(source => ({ path: source.name, sources: [source] })));
  // Start with the file on screen, then with the folders that hold most.
  groups.sort((a, b) => b.sources.includes(files.source) - a.sources.includes(files.source) || b.sources.length - a.sources.length);

  async function readSource(source, group, versions) {
    const own = pairs.filter(pair => pair.source === source && !pair.error && !pair.target.absent), options = optionsFor(own[0]), empty = blank(source.name);
    const parse = data => { try { return data === null ? null : readPair(typeof data === 'string' ? data : decode(data, options.format).text, empty, { ...options, locale: undefined })[0]; } catch { return null; } };
    const then = (name, path) => group.shared ? earlierPath(name, group.path + '/', path + '/') : earlierPath(name, source.name, path);
    const tree = readPair(source.saved, empty, { ...options, locale: undefined })[0], history = followSource(tree), order = [];
    const add = (tree, i) => { if (tree) { order.push(versions[i].id); history.add(tree, versions[i].id); } };
    if (group.shared) {
      const different = await differentVersions(versions.length, async i => {
        const data = await load(versions[i].id, then(source.name, versions[i].path));
        try { return data && decode(data, options.format).text; } catch { return null; }
      });
      for (const [i, text] of different) add(parse(text), i);
    } else {
      // Versions arrive in any order, but have to be read from new to old.
      const waiting = new Map();
      let next = 0;
      await Promise.all(versions.map(async ({ id, path }, i) => {
        waiting.set(i, parse(await load(id, path)));
        for (; waiting.has(next); next++) { add(waiting.get(next), next); waiting.delete(next); }
      }));
    }
    const commits = new Map(versions.map(version => [version.id, version])), shared = new Map(), found = new Map();
    await Promise.all(own.map(async pair => {
      const options = optionsFor(pair), [, target] = readPair(source.saved, pair.target.saved, options);
      const kept = await unchangedSince(suspects(tree, target, history.changes), order, async id => {
        const { path, parent } = commits.get(id), key = id + ':' + pair.target.name;
        if (!parent) return null;
        const data = await (shared.get(key) ?? shared.set(key, load(parent, source === pair.target ? then(source.name, path) : then(pair.target.name, path))).get(key));
        // All languages of a string catalog are in one file, other files are read once.
        if (source !== pair.target) shared.delete(key);
        try { return data && readPair(source.saved, decode(data, options.format).text, options)[1]; } catch { return null; }
      });
      found.set(pair, { first: versions.at(-1)?.date, found: kept.map(item => ({ ...item, since: commits.get(item.id).date })) });
    }));
    // All languages of a file or none, so an interrupted search can go on later.
    if (folder === project) for (const [pair, past] of found) pair.past = past;
  }

  try {
    toast(t('checking') + '…');
    for (const group of groups) {
      if (folder !== project) return;
      const versions = await changesOf(repository, group.path);
      cut ??= versions.cut;
      await Promise.all(group.sources.map(source => readSource(source, group, versions)));
      if (cut) break;
    }
  } catch (error) { cut = error; }
  if (folder !== project) return;
  pairs.filter(pair => pair.past).forEach(analyse);
  const isOld = issue => issue.code === 'outdated';
  if (!files.result.issues.some(isOld)) files = pairs.find(pair => pair.result.issues.some(isOld)) ?? files;
  resetFilters();
  render();
  if (files.result.issues.some(isOld)) { $('filter').value = 'outdated'; refresh(); }
  toast(!cut ? '' : cut instanceof GitHubError ? explain(cut) : cut.message);
}

function renderPast() {
  $('past').hidden = !folder?.repository;
  if (!folder?.repository) return;
  const done = pairs.filter(pair => pair.past), left = unread().length, sources = new Set(done.map(pair => pair.source)).size;
  const old = pair => pair.result.issues.filter(issue => issue.code === 'outdated').length;
  const own = old(files), all = done.reduce((sum, pair) => sum + old(pair), 0), first = done.map(pair => pair.past.first).filter(Boolean).sort()[0];
  html('past', '<h3>' + t('pastTitle') + '</h3><p>' + (done.length ? (all ? all + ' ' + t('pastFound') : t('pastNone')) + ' ' + t('pastFrom') + ' ' + esc(first ?? '') + '.' : t('pastAbout')) + '</p>' +
    (done.length && left ? '<p>' + t('pastPart') + ' ' + sources + ' / ' + (sources + left) + '</p>' : '') +
    (folder.same?.size ? '<p>' + folder.same.size + ' ' + t('sameHidden') + ' <button class="textlink" id="showSame">' + t('showAgain') + '</button></p>' : '') +
    (left ? '<button class="border" id="readPast">' + t(done.length ? 'pastGoOn' : 'readPast') + '</button>' : '') +
    (own ? '<button class="border" id="showPast">' + t('pastShow') + ' (' + own + ')</button>' : '') +
    (all ? '<button class="border" id="askMeaning">' + t('askMeaning') + '</button>' : ''));
  if (left) $('readPast').onclick = async () => { $('readPast').disabled = true; await readPast(); if ($('readPast')) $('readPast').disabled = false; };
  if (own) $('showPast').onclick = () => { $('search').value = ''; $('filter').value = 'outdated'; refresh(); };
  if (all) $('askMeaning').onclick = askMeaning;
  if (folder.same?.size) $('showSame').onclick = () => { folder.same = null; done.forEach(analyse); render(); };
}

// A language model decides whether a new wording means the same. People ask the one they already use.
async function askMeaning() {
  const project = folder, changes = [...new Map(pairs.flatMap(pair => pair.result.issues.filter(issue => issue.code === 'outdated')).map(issue => [JSON.stringify([issue.before, issue.after]), issue])).entries()];
  const finish = same => {
    if (folder !== project) return;
    folder.same = new Set([...folder.same ?? [], ...same]);
    pairs.filter(pair => pair.past).forEach(analyse);
    $('modal').close();
    resetFilters();
    render();
    if (files.result.issues.some(issue => issue.code === 'outdated')) { $('filter').value = 'outdated'; refresh(); }
    toast(same.length + ' ' + t('sameHidden'));
  };
  const text = question(changes.map(([, issue]) => issue));
  open(t('askMeaning'), '<p>' + t('meaningAbout') + '</p>' +
    '<ol class="steps"><li>' + t('otherCopy') + ' <button class="border" id="copyQuestion">' + t('copyQuestion') + '</button></li><li><label for="answer">' + t('otherPaste') + '</label><textarea id="answer" spellcheck="false" placeholder="1: same&#10;2: changed"></textarea></li></ol>' +
    '<p role="alert" id="invalid"></p><button class="primary" id="useAnswer">' + t('useAnswer') + '</button>');
  $('copyQuestion').onclick = async () => {
    try { await navigator.clipboard.writeText(text); }
    catch { $('answer').value = text; $('answer').select(); document.execCommand('copy'); $('answer').value = ''; }
    $('copyQuestion').textContent = t('copied');
  };
  $('useAnswer').onclick = () => {
    const answers = readAnswer($('answer').value, changes.length);
    if (!answers.size) { $('invalid').textContent = t('noAnswer'); return; }
    finish([...answers].filter(([, same]) => same).map(([index]) => changes[index][0]));
  };
}

function renderCode() {
  $('code').hidden = !folder;
  if (!folder) return;
  if (!folder.code) {
    html('code', '<h3>' + t('codeTitle') + '</h3><p>' + t('scanAbout') + '</p><button class="border" id="scan">' + t('scan') + '</button>');
    $('scan').onclick = async () => { $('scan').disabled = true; await scanCode(); if ($('scan')) $('scan').disabled = false; };
    return;
  }
  const { uses, missing, unfilled, unused, hardcoded } = folder.code, [count, gaps, idle, hard] = [missing, unfilled, unused, hardcoded].map(list => list.reduce((sum, { issues }) => sum + issues.length, 0));
  const extras = pairs.reduce((sum, pair) => sum + pair.result.issues.filter(issue => issue.code === 'extra').length, 0);
  html('code', '<h3>' + t('codeTitle') + '</h3><p>' + uses.size + ' ' + t('scanned') + '</p>' + (count ? '<button class="border" id="lost">' + count + ' ' + t('lost') + '</button>' : '<p>' + t('noneLost') + '</p>') +
    (gaps ? '<button class="border" id="gaps">' + gaps + ' ' + t('gaps') + '</button>' : '') +
    (hard ? '<button class="border" id="hard">' + hard + ' ' + t('hard') + '</button>' : '') +
    (idle ? '<button class="border" id="idle">' + idle + ' ' + t('idle') + '</button>' : '') +
    (extras ? '<button class="border" id="prune">' + t('prune') + '</button>' : ''));
  if (count) $('lost').onclick = () => showPlaces('lost', folder.code.missing);
  if (gaps) $('gaps').onclick = () => showPlaces('gaps', folder.code.unfilled);
  if (hard) $('hard').onclick = () => showPlaces('hard', folder.code.hardcoded);
  if (idle) $('idle').onclick = () => showPlaces('idle', folder.code.unused);
  if (extras) $('prune').onclick = () => { if (confirm(t('pruneConfirm'))) changeAll((pair, ...rest) => removeExtra(...rest, undefined, path => uses.use(path, pair.target.name)), t('pruned')); };
}

function showPlaces(name, list) {
  const { repository } = folder, corrected = name === 'hard' ? folder.corrected : [], count = corrected.reduce((sum, file) => sum + file.count, 0);
  open(t(name + 'Title'), '<p>' + t(name + 'About') + '</p>' + (count ? '<p>' + t('hardFixAbout') + '</p><div class="row"><button class="primary" id="hardFix">' + t('hardFix') + ' (' + count + ')</button></div>' : '') + '<ul class="places">' + list.flatMap(({ file, issues }) => issues.map(issue => {
    const place = esc(file + ':' + issue.line);
    return '<li><code>' + esc(issue.path.join('.')) + '</code>' + (issue.missing ? '<span>' + t('gapsNeeds') + ' <code>' + esc(issue.missing.join(' ')) + '</code></span>' : '') + (issue.keys ? '<span>' + t('hardKey') + ' <code>' + esc(issue.keys[0]) + '</code></span>' : '') + (repository ? '<a target="_blank" rel="noopener noreferrer" href="' + esc(linkTo(repository, 'blob', file, issue.line)) + '">' + place + '</a>' : '<span>' + place + '</span>') + '</li>';
  })).join('') + '</ul>');
  if (count) $('hardFix').onclick = () => downloadFiles(corrected, 'dizelint-code.zip');
}

// Where may the code use this key, or a key inside it?
function usePlace(path, node) {
  if (node?.type === 'object' && node.items.size) for (const [key, child] of node.items) { const place = usePlace([...path, key], child); if (place) return place; }
  return folder.code.uses.use(path, files.target.name);
}

function commit(issue, value) {
  try {
    const { source, target } = files, options = optionsFor(files);
    const updated = value !== undefined && value === issue.suggestion ? applySuggestion(source.text, target.text, options, issue)
      : write(source.text, target.text, options, issue.path, value);
    check(source === target ? updated : source.text, updated, options);
    remember();
    files.target.text = updated;
    analyseShared();
    // Stay here while the same problem is left, otherwise go on with the next one.
    const left = value !== undefined && files.result.issues.some(other => id(other) === id(issue));
    active = left ? id(issue) : id(filtered[filtered.indexOf(issue) + 1]) ?? id(issue);
    render();
    toast(t(left ? 'stillThere' : 'applied'));
  } catch (error) { toast(error.message === 'array-order' ? t('order') : error instanceof ManualEdit ? t('manual') : error.message); }
}

// A text with plurals needs the sentence and every form of its language.
function pluralEditor(action, issue, { text, variables }) {
  const field = (id, label, value, hint) => '<label class="label" for="' + id + '">' + label + '</label><textarea id="' + id + '" dir="auto" rows="2" placeholder="' + esc(hint) + '">' + esc(value) + '</textarea>';
  action.insertAdjacentHTML('beforeend', '<div class="hint">' + t('pluralHint') + '</div>' + field('draft', t('sentence'), text, text) +
    variables.map(({ name, forms, source }, i) => forms.map(form => field('form-' + i + '-' + form, '<code>' + esc(name) + '</code>&nbsp;· ' + t('form_' + form), '', source[form])).join('')).join('') +
    '<div class="row"><div class="spacer"></div><button class="quiet" id="cancel">' + t('cancel') + '</button><button class="primary" id="save">' + t('save') + '</button></div>');
  $('save').onclick = () => {
    const empty = [...action.querySelectorAll('textarea')].find(area => !area.value.trim());
    if (empty) { empty.focus(); return toast(t('fillAll')); }
    commit(issue, { text: $('draft').value, variables: Object.fromEntries(variables.map(({ name, forms }, i) =>
      [name, Object.fromEntries(forms.map(form => [form, $('form-' + i + '-' + form).value]))])) });
  };
  $('cancel').onclick = detail;
  $('draft').focus();
}

// One plain sentence about the problem, and one about what it means for the people who use the app.
function explanation(issue) {
  const code = value => '<code>' + esc(value) + '</code>', list = values => [...new Set(values)].map(code).join(', '), language = esc(targetName());
  const say = (key, values = {}) => t(key).replace(/\[(\w+)\]/g, (_, name) => values[name] ?? '');
  const { missing = [], unexpected = [] } = issue;
  if (issue.quoted) return [say('say_quoted', { missing: list(missing) }), say('why_quoted', { missing: list(missing) })];
  if (issue.fuzzy) return [say('say_fuzzy'), say('why_fuzzy')];
  if (['placeholder', 'tag'].includes(issue.code)) {
    const kind = issue.code === 'tag' ? 'tag' : 'var';
    if (String([...missing].sort()) === String([...unexpected].sort())) return [say('say_order'), say('why_order')];
    if (missing.length && unexpected.length) return [say('say_' + kind + '_changed', { missing: list(missing), found: list(unexpected) }), say('why_' + kind + '_changed', { missing: list(missing), found: list(unexpected) })];
    if (missing.length) return [say('say_' + kind + '_missing', { missing: list(missing) }), say('why_' + kind + '_missing', { missing: list(missing) })];
    return [say('say_' + kind + '_extra', { found: list(unexpected) }), say('why_' + kind + '_extra', { found: list(unexpected) })];
  }
  if (issue.code === 'foreign') return [say('say_foreign', { found: list(unexpected) }), say('why_foreign')];
  if (issue.code === 'link') return [say('say_link', { found: list(unexpected) }), say('why_link')];
  if (issue.code === 'opposite') return [say('say_opposite', { own: esc(issue.own), other: esc(issue.opposite) }), say('why_opposite')];
  if (issue.code === 'number') return [say('say_number', { missing: list(missing), found: list(unexpected) }), say('why_number')];
  if (issue.code === 'icu') return [say('say_icu', { side: t(issue.side ?? 'target') }), say('why_icu') + ' ' + code(issue.detail)];
  if (issue.code === 'type') return [say('say_type'), say('why_type', { expected: code(issue.sourceType), found: code(issue.targetType) })];
  if (issue.code === 'duplicate') return [say('say_duplicate'), t('repeated') + ' ' + t('line') + ' ' + issue.firstLine];
  if (issue.code === 'extra' && folder?.code) {
    const place = usePlace(issue.path, nodeIn(data.target, issue.path));
    return [say('say_extra'), place ? t('usedIn') + ' ' + code(place) : t('notUsed')];
  }
  if (issue.code === 'plural') return [say('say_plural', { form: esc(t('form_' + issue.category)), language }), say('why_plural', { language })];
  return [say('say_' + issue.code, { language }), say('why_' + issue.code, { language })];
}

// The variables of the source, to insert them without typing.
function insertable(issue) {
  const text = from('source', issue);
  if (typeof text !== 'string' || usesIcu(text, text, syntax)) return [];
  return [...new Set([...simpleTokens(text, { objects: ['strings', 'stringsdict', 'xcstrings'].includes(formatOf(files.source.name)) }).map(token => token.raw), ...(issue.code === 'tag' ? issue.missing : [])])];
}

function detail() {
  if (files.error) {
    const side = files.error.side === 'source' ? 'source' : 'target';
    html('detail', '<div class="empty"><h2>' + t('unreadable') + '</h2><p>' + esc(files[side].name) +
      (files.error.line ? ' · ' + t('line') + ' ' + files.error.line : '') + ' · ' + esc(files.error.detail ?? files.error.message) +
      '</p><button class="border" id="fix">' + t('editFile') + '</button></div>');
    $('fix').onclick = () => rawEditor(side, files.error.line);
    return;
  }
  const issue = filtered.find(i => id(i) === active);
  if (!issue) {
    html('detail', '<div class="empty"><h2>' +
      (result.issues.length ? t('nothing') : t('done')) + '</h2>' + (result.issues.length ? '' : t('clean')) + '</div>');
    return;
  }
  const index = filtered.indexOf(issue), side = issue.side ?? 'target', suggestion = issue.suggestion;
  const block = (label, text) => '<div class="sentence"><div class="label">' + label + '</div><div class="phrase" dir="auto">' + text + '</div></div>';
  function originals() {
    if (issue.code !== 'outdated') return from('source', issue) === undefined ? '' : block(t('source'), highlight(display(from('source', issue)), issue.missing, 'source'));
    // Show what the source said when this was translated, and what it says now.
    const [before, after] = wordDiff(issue.before, issue.after).map((parts, i) => parts.map(({ text, changed }) => changed && text.trim() ? '<mark class="word ' + (i ? 'source' : 'target') + '">' + esc(text) + '</mark>' : esc(text)).join(''));
    return block(t('sourceThen'), before) + block(t('sourceNow') + ' <span>' + t('changedOn') + ' ' + esc(issue.since) + '</span>', after);
  }
  const translation = from('target', issue), language = esc(targetName());
  const [title, why] = explanation(issue);
  const removable = files.source !== files.target;
  const plurals = issue.code === 'missing' && issue.sourceType === 'composed' && pluralOutline(files.source.text, files.target.text, optionsFor(files), issue.path);
  const editable = !['extra', 'duplicate', 'type'].includes(issue.code) && issue.sourceType === 'string' && side === 'target';
  html('detail', '<div class="row detail-head"><h3 class="' + issue.code + '">' + t(issue.code) + '</h3>' +
    '<div class="spacer"></div><span class="pager">' + (index + 1) + ' / ' + filtered.length + '</span>' +
    '<button class="square" id="prev"></button><button class="square" id="next"></button></div>' +
    '<h2 class="what">' + title + '</h2><p class="why">' + why + '</p>' + originals() +
    (translation === undefined ? '' : block(language, highlight(display(translation), issue.unexpected, 'target'))) + '<div id="action"></div>' +
    '<p class="where"><code>' + esc(name(issue)) + '</code> · ' + esc(files[side].name) + (issue.targetType || side === 'source' ? ' · ' + t('line') + ' ' + (side === 'source' ? issue.sourceLine : issue.line) : '') + ' <span id="links"></span></p>');
  if (folder?.repository && !files.target.absent) {
    const file = files[side], line = side === 'source' ? issue.sourceLine : issue.line;
    // An edited file has other line numbers than the published one.
    html('links', '<a target="_blank" rel="noopener noreferrer" href="' + esc(linkTo(folder.repository, 'blob', file.name, file.text === file.saved ? line : undefined)) + '">' + t('github_line') + '</a> ');
  }
  $('links').insertAdjacentHTML('beforeend', '<button class="textlink" id="whole">' + t('editFile') + '</button>');
  $('whole').onclick = () => rawEditor(side, side === 'source' ? issue.sourceLine : issue.line);
  for (const id of ['prev','next']) {
    button(id, id, t(id));
    $(id).disabled = filtered.length === 1;
    $(id).onclick = () => { select(index + (id === 'next' ? 1 : -1)); $(id).focus({ preventScroll: true }); };
  }
  const action = $('action');
  if (plurals) {
    html('action', '<button class="primary" id="edit">' + t('enter') + '</button>');
    $('edit').onclick = () => { html('action', ''); pluralEditor(action, issue, plurals); };
  } else if (editable) {
    const start = suggestion ?? translation ?? '', tokens = insertable(issue);
    html('action', '<label class="label" for="draft">' + (suggestion !== undefined ? t('suggestion') : t('enter')) + ' <span>' + language + '</span></label>' +
      '<textarea id="draft" dir="auto" rows="2"></textarea>' + (tokens.length ? '<div class="tokens"><span>' + t('insert') + '</span>' + tokens.map((token, i) => '<button class="token" data-token="' + i + '">' + esc(token) + '</button>').join('') + '</div>' : '') +
      '<div class="row"><button class="primary" id="save">' + t('save') + '</button>' + (issue.code === 'outdated' ? '<button class="border" id="fits">' + t('stillFits') + '</button>' : '') + (filtered.length > 1 ? '<button class="quiet" id="skip">' + t('skip') + '</button>' : '') + '</div>');
    const draft = $('draft'), buttons = [...action.querySelectorAll('.token')];
    draft.value = start;
    const update = () => {
      $('save').disabled = !draft.value.trim() || draft.value === translation;
      for (const chip of buttons) chip.classList.toggle('used', draft.value.includes(tokens[chip.dataset.token]));
    };
    for (const chip of buttons) chip.onclick = () => {
      const token = tokens[chip.dataset.token], at = document.activeElement === draft || draft.selectionStart ? draft.selectionStart : draft.value.length;
      const gap = at && !/\s$/.test(draft.value.slice(0, at)) ? ' ' : '';
      draft.setRangeText(gap + token, at, draft.selectionEnd > at ? draft.selectionEnd : at, 'end');
      draft.focus();
      update();
    };
    draft.oninput = update;
    draft.onkeydown = event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !$('save').disabled) $('save').click(); };
    update();
    $('save').onclick = () => commit(issue, draft.value);
    if ($('skip')) $('skip').onclick = () => select(index + 1);
    if ($('fits')) $('fits').onclick = () => {
      files.past.found = files.past.found.filter(item => JSON.stringify(item.path) !== JSON.stringify(issue.path));
      active = id(filtered[index + 1]);
      analyseShared();
      render();
    };
  } else if (['extra', 'duplicate'].includes(issue.code) && side === 'target' && removable) {
    // Removing a repeated key takes the first one, which nothing uses.
    html('action', '<button class="border" id="remove">' + t(issue.code === 'extra' ? 'remove' : 'removeFirst') + '</button>');
    $('remove').onclick = () => { if (issue.code === 'duplicate' || nodeIn(data.target, issue.path)?.items === undefined || confirm(t('confirm'))) commit(issue, undefined); };
  } else {
    html('action', '<button class="border" id="fix">' + t('editFile') + '</button>');
    $('fix').onclick = $('whole').onclick;
  }
}

$('searchBox').insertAdjacentHTML('afterbegin', icon('search'));
$('search').oninput = $('filter').onchange = () => { $('list').scrollTop = 0; refresh(); };
$('list').onclick = e => {
  const btn = e.target.closest('[data-index]');
  if (btn) {
    select(Number(btn.dataset.index));
    if (matchMedia('(max-width: 780px)').matches) $('detail').scrollIntoView({ block: 'start' });
  }
};
$('lang').onclick = () => { lang = 1 - lang; stored(lang); render(); };
$('home').onclick = $('another').onclick = () => { working = false; $('openError').textContent = ''; render(); scrollTo(0, 0); };
$('resume').onclick = () => { working = true; render(); };
$('openForm').onsubmit = event => { event.preventDefault(); openAddress($('address').value); };
$('example').onclick = openExample;
$('two').onclick = () => askTwo();
$('more').onclick = () => {
  const language = targetName(), ready = repeated();
  open(t('more'), '<label class="label" for="syntax">' + t('format') + '</label><p class="soft">' + t('formatText') + '</p><select id="syntax">' + syntaxes.map(s => '<option value="' + s + '">' + ({ icu: 'ICU', laravel: 'Laravel' }[s] ?? t(s)) + '</option>').join('') + '</select>' +
    '<div class="option"><div class="label">' + t('reuse') + '</div><p class="soft">' + t('reuseText') + '</p>' + (ready.length ? '<button class="border" id="reuse">' + t('reuseDo').replace('[n]', ready.length) + ' · ' + esc(language) + '</button>' : '<p>' + t('reuseNone') + '</p>') + '</div>' +
    '<div class="option"><div class="label">' + t('sheet') + '</div><p class="soft">' + t('sheetText') + '</p><div class="row"><button class="border" id="toSheet">' + t('sheetSave') + ' · ' + esc(language) + '</button><button class="border" id="fromSheet">' + t('sheetOpen') + '</button></div><input type="file" accept=".xlsx" hidden id="sheetFile"><p role="alert" id="invalid"></p></div>' +
    '<div class="option"><div class="label">' + t('report') + '</div><p class="soft">' + t('reportText') + '</p><button class="border" id="report">' + t('reportSave') + '</button></div>');
  $('syntax').value = syntax;
  $('syntax').onchange = e => { syntax = e.target.value; resetFilters(); analyseAll(pairs).then(done => { if (done) { render(); toast(t('checked')); } }); };
  $('report').onclick = saveReport;
  if (ready.length) $('reuse').onclick = () => reuse(ready);
  $('toSheet').onclick = saveSheet;
  $('fromSheet').onclick = () => $('sheetFile').click();
  $('sheetFile').onchange = event => event.target.files[0] && openSheet(event.target.files[0]);
};

// The command line names files from inside the project, without the folder that was opened here.
const inProject = path => folder && !folder.repository ? path.split('/').slice(1).join('/') : path;
const shortPairs = () => pairs.map(pair => ({ source: inProject(pair.source.name), target: inProject(pair.target.name), locale: pair.locale, sourceLocale: pair.sourceLocale, pair }));

// The texts of this language that need a translator, as an Excel file.
function saveSheet() {
  const own = shortPairs(), label = labelOf(own.find(({ pair }) => pair === files)), rows = [];
  let left = 0;
  for (const one of own) if (labelOf(one) === label && !one.pair.error) {
    const { source, target, result } = one.pair, found = rowsFor({ source: one.source, target: one.target, language: label, sourceText: source.text, targetText: target.text, options: optionsFor(one.pair), issues: result.issues });
    rows.push(...found.rows);
    left += found.left;
  }
  if (!rows.length) { $('invalid').textContent = t('sheetEmpty'); return; }
  download('translations-' + label.replace(/[^\w-]+/g, '-') + '.xlsx', new Blob(toSheet(rows, label)));
  if (left) toast(left + ' ' + t('sheetLeft'));
}

// Missing texts of this language that have a translation in another place.
function repeated() {
  const own = shortPairs(), label = labelOf(own.find(({ pair }) => pair === files));
  return reusable(own.filter(one => labelOf(one) === label && !one.pair.error && !one.pair.target.absent).map(({ source, target, pair }) => ({ source, target, sourceText: pair.source.text, targetText: pair.target.text, options: optionsFor(pair), issues: pair.result.issues })), label);
}

async function reuse(rows) {
  const done = await fillIn(rows);
  if (!done) return;
  const left = new Set(done.refused.map(({ line }) => line)), shown = new Map(rows.filter(({ line }) => !left.has(line)).map(row => [row.original, row.translation]));
  open(t('reuse'), '<p>' + done.done + ' ' + t('sheetDone') + ' ' + t('reuseLook') + '</p><ul class="places">' + [...shown].slice(0, 200).map(([original, translation]) => '<li><span>' + esc(original) + '</span><span>' + esc(translation) + '</span></li>').join('') + '</ul>');
}

// Write translated rows into the open files. One undo step takes everything back.
async function fillIn(rows) {
  const own = shortPairs(), entries = new Map(own.flatMap(({ source, target, pair }) => [[source, pair.source], [target, pair.target]])), together = {};
  const result = applyRows(rows, own, path => entries.get(path)?.text, syntax);
  for (const [path, text] of result.files) { remember(entries.get(path), together); entries.get(path).text = text; }
  if (!await analyseAll(pairs)) return;
  render();
  return result;
}

// Read the Excel file again, once it is filled in.
async function openSheet(file) {
  try {
    if (file.size > 25000000) throw new Error(t('limit'));
    const result = await fillIn(await fromSheet(await file.arrayBuffer()));
    if (!result) return;
    const { done, refused } = result;
    open(t('sheet'), '<p>' + done + ' ' + t('sheetDone') + '</p>' + (refused.length ? '<p>' + refused.length + ' ' + t('sheetRefused') + '</p><ul class="places">' + refused.map(({ line, key, code, issue }) => '<li><code>' + esc(key) + '</code><span>' + t('line') + ' ' + line + ': ' + (issue ? explanation(issue)[0] : t(code === 'manual' ? 'manual' : 'sheet_' + code)) + '</span></li>').join('') + '</ul>' : ''));
    toast('');
  } catch (error) { if ($('invalid')) $('invalid').textContent = t('error') + ' ' + error.message; else toast(error.message); }
}
$('close').onclick = () => $('modal').close();
$('help').onclick = () => open(t('help'), ['help_what', 'help_open', 'help_fix', 'help_save', 'help_percent'].map(k => '<p>' + t(k) + '</p>').join(''));
$('licenses').onclick = () => open(t('licenses'), $('credits').innerHTML);
const saveReport = () => download('dizelint-report.json', JSON.stringify(pairs.filter(pair => !pair.error).map(({ source, target, locale, result }) => ({
  source: source.name, target: target.name, ...(source === target && { locale }), checked: result.checked,
  issues: target.absent && target.text === target.saved ? [absentFile] : result.issues
})), null, 2));
$('download').onclick = () => {
  const changed = changedFiles();
  if (changed.length > 1) {
    downloadFiles(changed, 'dizelint-changes.zip');
    for (const file of changed) file.saved = file.text;
    return render();
  }
  // The changed file may belong to another language than the one on screen.
  if (!changed.length) return;
  const [only] = changed, file = only.name.split('/').at(-1);
  download(file.slice(0, -extension(file).length) + '.checked' + extension(file), encodeFile(only));
  only.saved = only.text;
  render();
};
$('cards').onclick = e => {
  const code = e.target.closest('[data-code]')?.dataset.code;
  if (!code) return;
  const own = pairs.filter(pair => pair.locale === code);
  view(own.find(pair => pair.error || pair.result.issues.length) ?? own[0]);
  $('cards').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
};
$('fileSelect').onchange = e => view(pairs[e.target.value]);
$('sourceSelect').onchange = e => openMany(folder.found, e.target.value, folder.repository);
$('tell').onclick = tellMaintainers;
$('folder').onclick = () => $('folderInput').click();
$('folderInput').onchange = e => {
  const list = [...e.target.files];
  e.target.value = '';
  if (list.length) openMany(new Map(list.map(file => [file.webkitRelativePath || file.name, file])));
};
// Dropping beside the file areas must not replace the page with the file.
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => {
  e.preventDefault();
  dropped(e.dataTransfer).then(({ one, found }) => found ? openMany(found) : askTwo(one), error => toast(error.message));
});
window.addEventListener('beforeunload', e => {
  if (dirty()) { e.preventDefault(); e.returnValue = true; }
});
render();
// "index.html#TeamNewPipe/NewPipe" opens a repository, so a result can be shared as a link.
if (parseRepository(decodeURIComponent(location.hash.slice(1)))) openAddress(decodeURIComponent(location.hash.slice(1)));
