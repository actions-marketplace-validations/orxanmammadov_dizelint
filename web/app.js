import { check, localeOf, rules, syntaxes } from '../lib/check.js';
import { valueAt, edit } from '../lib/edit.js';
import { simpleTokens } from '../lib/tokens.js';
import { absentFile, languagesIn, pairCatalogs, progress } from '../lib/pairs.js';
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
let lang = 0;
const t = key => messages[lang][key];
const entry = (name, text, absent = false) => ({ name, text, saved: text, undone: [], absent });
function samples() {
  const source = entry('en.json', en);
  return [{ source, target: entry('tr.json', tr), locale: 'tr' }, { source, target: entry('az.json', az), locale: 'az' }];
}
// Every pair has a source, a target and its latest result. "files" is the pair on screen.
let pairs = samples(), files = pairs[0], folder = null;
// Flutter's .arb files are JSON with extra keys for descriptions.
const isCatalog = name => /\.(?:json|arb)$/i.test(name);
const formatFor = (...names) => names.some(name => /\.arb$/i.test(name)) ? 'arb' : 'json';
const parse = text => JSON.parse(text.replace(/^\uFEFF/, ''));
let result, data, active, filtered, sample = true, syntax = 'auto', timer, run = 0;
const dirty = () => pairs.some(pair => pair.target.text !== pair.target.saved);
const wait = () => new Promise(resolve => setTimeout(resolve));
const name = issue => issue.path.map(k => String(k).replaceAll('\\','\\\\').replaceAll('.', '\\.')).join('.') || '""';
const from = (side, issue) => valueAt(data[side], side === 'source' && issue.sourcePath || issue.path);
// One message can have both a variable and a tag problem.
const id = issue => issue && issue.code + issue.pointer;
const display = value => typeof value === 'string' ? value : JSON.stringify(value);
const sym = code => code === 'placeholder' ? 'braces' : code;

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

function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function analyse(pair) {
  try {
    pair.result = check(pair.source.text, pair.target.text, { syntax, format: formatFor(pair.source.name, pair.target.name),
      sourceLocale: localeOf(pair.source.name), locale: localeOf(pair.locale ?? pair.target.name) });
    pair.error = null;
  } catch (error) {
    // An unreadable translation still counts as work to do.
    const checked = error.side === 'target' ? check(pair.source.text, '{}', { format: formatFor(pair.source.name) }).checked : 0;
    pair.result = { checked, issues: [] };
    pair.error = error;
  }
}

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
  files = pairs.find(pair => pair.error || pair.result.issues.length) ?? pairs[0];
  sample = false;
  resetFilters();
  render();
}

function load(side, text, filename, typed) {
  if (new Blob([text]).size > 5000000) throw new Error(t('limit'));
  // Text typed for one file of a project stays in that project.
  if (typed && !sample && pairs.length > 1) {
    check(side === 'source' ? text : '{}', side === 'target' ? text : '{}', { syntax, format: formatFor(files[side].name) });
    if (side === 'target') remember();
    files[side].text = text;
    if (side === 'source') files.source.saved = text;
    analyseAll(pairs.filter(pair => pair[side] === files[side])).then(done => done && render());
    return true;
  }
  check(side === 'source' ? text : files.source.text, side === 'target' ? text : files.target.text, { syntax, format: formatFor(filename) });
  if ((side === 'target' || pairs.length > 1) && dirty() && !confirm(t('discard'))) return false;
  const pair = { source: files.source, target: files.target, [side]: entry(filename, text) };
  run++;
  analyse(pair);
  folder = null;
  show([pair]);
  return true;
}

// Read only the files that belong to a pair. "found" maps paths to File objects.
async function openMany(found, language) {
  try {
    const paths = [...found.keys()].filter(path => isCatalog(path) && !/(?:^|\/)(?:node_modules|\.[^/]*)\//.test(path));
    const languages = language ? [language] : languagesIn(paths);
    let source, matched = [];
    for (source of languages) {
      matched = pairCatalogs(paths, source).pairs;
      if (matched.length) break;
    }
    if (!matched.length) throw new Error(t('noPairs'));
    if (dirty() && !confirm(t('discard'))) return render();
    toast(t('checking') + '…');
    const entries = new Map();
    async function read(path) {
      if (entries.has(path)) return entries.get(path);
      const file = found.get(path);
      if (file.size > 5000000) throw new Error(path + ' · ' + t('limit'));
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
      catch { throw new Error(path + ' · ' + t('error')); }
      entries.set(path, entry(path, text));
      return entries.get(path);
    }
    const list = [];
    for (const { source: from, target, locale, absent } of matched) {
      list.push({ source: await read(from), target: absent ? entry(target, '{}\n', true) : await read(target), locale });
    }
    if (!await analyseAll(list)) return;
    folder = { found, source, languages: languagesIn(paths) };
    show(list);
    toast('');
  } catch (error) { toast(error.message); }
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
    if (handle.kind === 'file') { if (isCatalog(path)) found.set(path, await handle.getFile()); }
    else if (!skip(handle.name)) for await (const child of handle.values()) await visitHandle(child, path + '/' + child.name);
  }
  async function visitEntry(item, path) {
    if (item.isFile) { if (isCatalog(path)) found.set(path, await new Promise((resolve, reject) => item.file(resolve, reject))); }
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
  $('languages').hidden = pairs.length < 2;
  if (pairs.length < 2) return;
  const groups = new Map();
  for (const pair of pairs) {
    if (!groups.has(pair.locale)) groups.set(pair.locale, { ready: 0, checked: 0, errors: 0, copies: 0, unreadable: false, changed: false });
    const group = groups.get(pair.locale), { ready, checked } = progress(pair.result);
    if (!pair.error) group.ready += ready;
    group.checked += checked;
    group.errors += pair.result.issues.filter(i => i.severity === 'error').length;
    group.copies += pair.result.issues.filter(i => i.code === 'untranslated').length;
    group.unreadable ||= !!pair.error;
    group.changed ||= pair.target.text !== pair.target.saved;
  }
  // Round down, so 100 means that nothing is left.
  const cards = [...groups].map(([code, group]) => ({ code, name: languageName(code), ...group,
    percent: group.checked ? Math.floor(group.ready / group.checked * 100) : group.unreadable ? 0 : 100 }))
    .sort((a, b) => a.name.localeCompare(b.name, lang ? 'en' : 'tr'));
  $('languagesTitle').textContent = t('languages');
  $('languagesCount').textContent = cards.length;
  html('cards', cards.map(card => '<button class="card' + (card.percent === 100 && !card.unreadable ? ' full' : '') +
    '" data-code="' + esc(card.code) + '" aria-pressed="' + (card.code === files.locale) + '">' +
    '<span class="card-top"><strong>' + esc(card.name) + '</strong>' + (card.changed ? '<i title="' + t('changed') + '" aria-label="' + t('changed') + '"></i>' : '') +
    '<b>' + card.percent + '%</b></span><span class="bar-track"><span style="width:' + card.percent + '%"></span></span>' +
    '<small>' + esc(card.code) + ' · ' + (card.unreadable ? t('unreadable') : card.errors ? card.errors + ' ' + (card.errors === 1 && lang ? 'error' : t('issues')) :
      card.copies ? card.copies + ' ' + t('copies') : t('ready')) + '</small></button>').join(''));
  const own = pairs.filter(pair => pair.locale === files.locale);
  $('fileSelect').hidden = own.length < 2;
  $('fileSelect').setAttribute('aria-label', t('file'));
  html('fileSelect', own.map(pair => '<option value="' + pairs.indexOf(pair) + '">' + esc(pair.target.name) + ' · ' +
    (pair.error ? t('unreadable') : pair.target.absent ? t('newFile') : pair.result.issues.length) + '</option>').join(''));
  $('fileSelect').value = pairs.indexOf(files);
  $('sourceLanguage').hidden = !folder;
  if (folder) {
    $('sourceLabel').textContent = t('source');
    html('sourceSelect', folder.languages.map(code => '<option value="' + esc(code) + '">' + esc(languageName(code)) + '</option>').join(''));
    $('sourceSelect').value = folder.source;
  }
}

function view(pair) {
  files = pair;
  resetFilters();
  render();
}

function rawEditor(side) {
  const file = files[side];
  open(t(side) + ' · ' + file.name,
    '<textarea aria-label="JSON" id="raw" spellcheck="false"></textarea><p role="alert" id="invalid"></p>' +
    '<div class="row"><button id="browse" class="border">' + icon('up') + t('change') + '</button>' +
    '<div class="spacer"></div><button class="primary" id="use">' + t('load') + '</button></div>');
  $('raw').value = file.text;
  $('raw').focus();
  $('raw').select();
  $('browse').onclick = () => $(side + 'File').click();
  $('use').onclick = () => {
    try {
      if (load(side, $('raw').value, side + '.' + formatFor(file.name), true)) $('modal').close();
    } catch (e) { $('invalid').textContent = t('validate') + ' ' + e.message; }
  };
}

function fileBox(side) {
  const file = files[side];
  html(side, '<span class="file-icon">' + icon('braces', 24) + '</span>' +
    '<div class="file-info"><div class="label">' + t(side) + '</div><strong dir="auto">' + esc(file.name) + '</strong></div>' +
    '<button class="square" id="' + side + 'Paste"></button>' +
    '<button class="border" id="' + side + 'Pick">' + icon('up') + t('change') + '</button>' +
    '<input type="file" accept=".json,.arb,application/json" multiple hidden id="' + side + 'File">');
  button(side + 'Paste', 'edit', t('paste') + ' · ' + t(side));
  $(side + 'Paste').onclick = () => rawEditor(side);
  $(side + 'Pick').onclick = () => $(side + 'File').click();
  async function upload(f) {
    if (!f) return;
    try {
      if (f.size > 5000000) throw new Error(t('limit'));
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer());
      if (load(side, text, f.name) && $('modal').open) $('modal').close();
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

function render() {
  document.documentElement.lang = lang ? 'en' : 'tr';
  document.title = 'DizeLint · ' + t('title');
  for (const id of ['title', 'sample', 'heading', 'note']) $(id).textContent = t(id);
  $('sample').hidden = !sample;
  $('reset').hidden = sample && !dirty();
  $('lang').innerHTML = icon('globe') + (lang ? 'TR' : 'EN');
  $('lang').title = lang ? 'Türkçe' : 'English';
  for (const [id, symbol] of Object.entries({ reset: 'undo', help: 'help', privacy: 'lock', folder: 'folder', report: 'csv', download: 'down' })) {
    html(id, icon(symbol) + t(id));
  }
  $('licenses').textContent = 'DizeLint ' + VERSION + ' · ' + t('licenses');
  button('close', 'close', t('close'));
  html('flow', icon('arrow', 20));
  reset.setAttribute('aria-label',t('reset'));
  reset.title=t('reset');
  for (const side of ['source','target']) fileBox(side);
  if (!files.result) pairs.forEach(analyse);
  renderLanguages();
  result = files.result;
  if (!files.error) data = { source: parse(files.source.text), target: parse(files.target.text) };
  const errors = result.issues.filter(i => i.severity === 'error').length;
  const warns = result.issues.length - errors;
  html('summary', '<span>' + result.checked + ' ' + t('keys') + '</span>' +
    '<span class="stat err">' + errors + ' ' + (errors === 1 && lang ? 'error' : t('issues')) + '</span>' +
    '<span class="stat warn">' + warns + ' ' + (warns === 1 && lang ? 'warning' : t('warnings')) + '</span>' +
    '<div class="spacer"></div><button id="undo" class="quiet" ' + (files.target.undone.length ? '' : 'disabled') + '>' + icon('undo') + t('undo') + '</button>' +
    '<label class="format"><span>' + t('format') + '</span><select id="syntax" aria-label="' + t('format') + '">' +
    syntaxes.map(s => '<option value="' + s + '">' + ({ icu: 'ICU', laravel: 'Laravel' }[s] ?? t(s)) + '</option>').join('') + '</select></label>');
  $('syntax').value = syntax;
  $('syntax').onchange = e => { syntax = e.target.value; resetFilters(); analyseAll(pairs).then(done => done && render()); };
  $('undo').onclick = () => { const previous = files.target.undone.pop(); files.target.text = previous.text; active = previous.active; analyse(files); render(); toast(t('back')); };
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

function refresh() {
  const query = $('search').value.trim().toLowerCase();
  const by = $('filter').value;
  filtered = result.issues.filter(issue => (by === 'all' || issue.code === by) &&
    (!query || [name(issue), issue.pointer, display(from('source', issue)), display(from('target', issue))]
      .some(x => x?.toLowerCase().includes(query))));
  if (!filtered.some(i => id(i) === active)) active = id(filtered[0]);
  $('count').textContent = filtered.length;
  html('list', filtered.map((issue, i) =>
    '<button class="item ' + issue.code + '" data-index="' + i + '" aria-pressed="' + (id(issue) === active) + '">' +
    '<span class="glyph">' + icon(sym(issue.code), 18) + '</span>' +
    '<span class="item-name"><code>' + esc(name(issue)) + '</code><small>' + t(issue.code) + '</small></span>' +
    icon('next', 15) + '</button>').join('') || '<p>' + (files.error ? t('unreadable') : result.issues.length ? t('nothing') : t('done')) + '</p>');
  detail();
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
  for (const { raw, offset } of simpleTokens(text)) {
    const index = rest.indexOf(raw);
    const cls = index < 0 ? '' : side;
    if (index >= 0) rest.splice(index, 1);
    output += esc(text.slice(start, offset)) + '<mark class="' + cls + '">' + esc(raw) + '</mark>';
    start = offset + raw.length;
  }
  return output + esc(text.slice(start));
}

function remember() {
  files.target.undone.push({ text: files.target.text, active });
  if (files.target.undone.length > 12) files.target.undone.shift();
}

function commit(issue, value) {
  try {
    const updated = edit(files.target.text, issue.path, value);
    check(files.source.text, updated, { syntax, format: formatFor(files.source.name, files.target.name) });
    remember();
    files.target.text = updated;
    active = id(filtered[filtered.indexOf(issue) + 1]) ?? id(issue);
    analyse(files);
    render();
    toast(t('applied'));
  } catch (error) { toast(error.message === 'array-order' ? t('order') : error.message); }
}

function detail() {
  if (files.error) {
    const side = files.error.side === 'source' ? 'source' : 'target';
    html('detail', '<div class="empty">' + icon('icu', 36) + '<h2>' + t('unreadable') + '</h2><p>' + esc(files[side].name) +
      (files.error.line ? ' · ' + t('line') + ' ' + files.error.line : '') + ' · ' + esc(files.error.detail ?? files.error.message) +
      '</p><button class="border" id="fix">' + icon('edit') + t('paste') + '</button></div>');
    $('fix').onclick = () => rawEditor(side);
    return;
  }
  const issue = filtered.find(i => id(i) === active);
  if (!issue) {
    html('detail', '<div class="empty">' + icon(result.issues.length ? 'search' : 'ok', 36) + '<h2>' +
      (result.issues.length ? t('nothing') : t('done')) + '</h2>' + (result.issues.length ? '' : t('clean')) + '</div>');
    return;
  }
  const index = filtered.indexOf(issue);
  function sentence(side) {
    const line = side === 'source' ? issue.sourceLine : issue.targetType ? issue.line : null;
    return '<div class="sentence"><div class="label">' + t(side) +
      '<span>' + esc(files[side].name) + (line ? ' · ' + t('line') + ' ' + line : '') + '</span></div>' +
      '<div class="phrase" dir="auto">' + highlight(display(from(side, issue)), side === 'source' ? issue.missing : issue.unexpected, side) + '</div></div>';
  }
  const suggestion = issue.suggestion !== undefined;
  const side = issue.side ?? 'target';
  const editable = issue.code !== 'extra' && issue.sourceType === 'string' && issue.code !== 'type' && side === 'target';
  let message = '';
  if (['placeholder', 'tag'].includes(issue.code) && !suggestion) {
    if (issue.missing.length) message += t('expected') + ' <code>' + esc(issue.missing.join(', ')) + '</code> ';
    if (issue.unexpected.length) message += t('found') + ' <code>' + esc(issue.unexpected.join(', ')) + '</code>';
  } else if (issue.code === 'duplicate') message = t('repeated') + ' ' + t('line') + ' ' + issue.firstLine;
  else if (issue.code === 'untranslated') message = t('sameText');
  else if (issue.code === 'icu') message = t(side) + ' · ' + esc(issue.detail);
  else if (issue.code === 'type') message = t('expected') + ' <code>' + issue.sourceType + '</code>';
  html('detail', '<div class="row detail-head"><span class="pill ' + issue.code + '">' + icon(sym(issue.code), 16) + t(issue.code) + '</span>' +
    '<div class="spacer"></div><span class="pager">' + (index + 1) + ' / ' + filtered.length + '</span>' +
    '<button class="square" id="prev"></button><button class="square" id="next"></button></div>' +
    '<h2 class="key">' + esc(name(issue)) + '</h2>' + sentence('source') + sentence('target') +
    '<div id="action">' + (message ? '<div class="hint">' + message + '</div>' : '') + '</div>');
  for (const id of ['prev','next']) {
    button(id, id, t(id));
    $(id).disabled = filtered.length === 1;
    $(id).onclick = () => { select(index + (id === 'next' ? 1 : -1)); $(id).focus({ preventScroll: true }); };
  }
  const action = $('action');
  function editor() {
    action.querySelector('.proposal')?.remove();
    action.insertAdjacentHTML('beforeend', '<label class="label" for="draft">' + t('enter') +
      '</label><textarea id="draft" dir="auto"></textarea><div class="row"><div class="spacer"></div>' +
      '<button class="quiet" id="cancel">' + t('cancel') + '</button><button class="primary" id="save">' + icon('ok') + t('save') + '</button></div>');
    $('draft').value = issue.suggestion ?? from('target', issue) ?? '';
    $('save').onclick = () => commit(issue, $('draft').value);
    $('cancel').onclick = detail;
    $('draft').focus();
  }
  if (suggestion) {
    html('action', '<div class="proposal"><div class="label">' + icon('bolt') + t('suggestion') + '</div>' +
      '<div class="phrase" dir="auto">' + highlight(issue.suggestion, issue.missing, 'source') + '</div>' +
      '<div class="row"><div class="spacer"></div><button class="quiet" id="edit">' + icon('edit') + t('edit') + '</button>' +
      '<button class="primary" id="apply">' + icon('ok') + t('apply') + '</button></div></div>');
    $('apply').onclick = () => commit(issue, issue.suggestion);
    $('edit').onclick = editor;
  } else if (issue.code === 'extra') {
    html('action', '<button class="border" id="remove">' + icon('trash') + t('remove') + '</button>');
    $('remove').onclick = () => { if (confirm(t('confirm'))) commit(issue, undefined); };
  } else if (issue.code === 'duplicate' && side === 'target') {
    // Removing a key takes the first one, which nothing uses.
    action.insertAdjacentHTML('beforeend', '<button class="border" id="remove">' + icon('trash') + t('removeFirst') + '</button>');
    $('remove').onclick = () => commit(issue, undefined);
  } else if (editable) {
    action.insertAdjacentHTML('beforeend', '<button class="border proposal" id="edit">' + icon('edit') + t('enter') + '</button>');
    $('edit').onclick = editor;
  } else {
    action.insertAdjacentHTML('beforeend', '<button class="border" id="fix">' + icon('edit') + t('paste') + '</button>');
    $('fix').onclick = () => rawEditor(side);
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
$('lang').onclick = () => { lang = 1 - lang; render(); };
$('close').onclick = () => $('modal').close();
$('help').onclick = () => open(t('help'), ['about','guide','exportHelp','limit'].map(k => '<p>' + t(k) + '</p>').join(''));
$('licenses').onclick = () => open(t('licenses'), $('credits').innerHTML);
$('report').onclick = () => download('dizelint-report.json', JSON.stringify(pairs.filter(pair => !pair.error).map(({ source, target, result }) => ({
  source: source.name, target: target.name, checked: result.checked,
  issues: target.absent && target.text === target.saved ? [absentFile] : result.issues
})), null, 2));
$('download').onclick = () => {
  const file = files.target.name.split('/').at(-1);
  download(file.replace(/\.(?:json|arb)$/i, '') + '.checked.' + formatFor(file), files.target.text);
  files.target.saved = files.target.text;
  renderLanguages();
};
$('reset').onclick = () => {
  if (!confirm(t('resetConfirm'))) return;
  run++;
  pairs = samples(); files = pairs[0]; folder = null;
  sample = true; syntax = 'auto';
  resetFilters(); render();
};
$('cards').onclick = e => {
  const code = e.target.closest('[data-code]')?.dataset.code;
  if (!code) return;
  const own = pairs.filter(pair => pair.locale === code);
  view(own.find(pair => pair.error || pair.result.issues.length) ?? own[0]);
  $('cards').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
};
$('fileSelect').onchange = e => view(pairs[e.target.value]);
$('sourceSelect').onchange = e => openMany(folder.found, e.target.value);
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
  dropped(e.dataTransfer).then(({ found }) => found ? openMany(found) : toast(t('note')), error => toast(error.message));
});
window.addEventListener('beforeunload', e => {
  if (dirty()) { e.preventDefault(); e.returnValue = true; }
});
render();
