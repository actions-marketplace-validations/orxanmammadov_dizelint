import { CatalogError, check, emptyCatalog, formatOf, localeOf, pointer, readPair } from './check.js';
import { simpleTokens, usesIcu } from './tokens.js';
import { ManualEdit, writeAll } from './write.js';
import { pluralForms } from './po.js';
import { CELL_LIMIT, readSheets, writeSheet } from './sheet.js';

// Texts for a translator, as an Excel file per language, and back.
export const exchanged = ['missing', 'blank', 'placeholder', 'icu', 'plural', 'number', 'opposite', 'foreign', 'link', 'outdated'];
const HEAD = ['Original', 'Translation', 'Note', 'Key', 'File', 'Language'];
const COLUMNS = [{ width: 55, style: 0 }, { width: 55, style: 1 }, { width: 40, style: 2 }, { width: 30, style: 2 }, { width: 30, style: 2 }, { width: 12, style: 2 }];
const at = (tree, path) => path.reduce((node, key) => node?.items?.get(key), tree);

/** The language of a pair, as the table and the messages name it. */
export const labelOf = ({ target, locale }) => locale ?? localeOf(target) ?? target;

const numbers = list => 'For numbers such as ' + list.slice(0, 5).join(', ');
function examples(locale, category, ordinal) {
  const rules = new Intl.PluralRules(locale, { type: ordinal ? 'ordinal' : 'cardinal' }), found = [];
  for (let n = 0; n <= 200 && found.length < 5; n++) if (rules.select(n) === category) found.push(n);
  return found;
}

function note(issue, original, options) {
  const list = values => [...new Set(values)].join(', ');
  if (issue.code === 'outdated') return 'The original changed. It was: ' + issue.before;
  if (issue.code === 'foreign') return 'This has a word of another language: ' + issue.unexpected.join(', ');
  if (issue.code === 'link') return 'Write the link without a space, as in [text](address). Now it is ' + issue.unexpected.join(', ');
  if (issue.code === 'opposite') return 'This has the same translation as ' + JSON.stringify(issue.opposite) + '. Correct the wrong one';
  if (issue.code === 'number') return 'The original says ' + issue.missing.join(', ') + ', the translation ' + issue.unexpected.join(', ');
  if (issue.code === 'icu') return 'The braces do not match. Keep their structure as in the original';
  if (issue.quoted) return "Write every apostrophe twice, as ''";
  if (issue.code === 'placeholder') return issue.missing.length && issue.unexpected.length ? 'Write ' + list(issue.missing) + ' in place of ' + list(issue.unexpected) : issue.missing.length ? 'Add ' + list(issue.missing) : 'Take out ' + list(issue.unexpected);
  if (usesIcu(original, original, options.syntax)) return 'Translate only the words inside the braces';
  const variables = list(simpleTokens(original, { objects: /strings/.test(options.format), percentNames: options.format === 'yaml' }).map(({ raw, offset }) => (original[offset - 1] === '%' && raw[0] === '{' ? '%' : '') + raw));
  return variables && 'Keep ' + variables;
}

/**
 * The texts of one language that need a translator, as rows like { original, translation, note, key, file, language }.
 * "left" counts the ones that do not fit in a table.
 */
export function rowsFor({ source, target, language, sourceText, targetText, options, issues }, codes = exchanged) {
  const [from, to] = readPair(sourceText, targetText, options), rows = [], seen = new Set();
  let left = 0;
  for (const issue of issues) {
    if (!codes.includes(issue.code) || issue.side === 'source' || seen.has(issue.pointer)) continue;
    const origin = at(from, issue.sourcePath ?? issue.path), current = at(to, issue.path)?.value;
    const row = (path, original, hint) => {
      if (typeof original !== 'string' || !original.trim() || original.length > CELL_LIMIT || (current?.length ?? 0) > CELL_LIMIT) { left++; return; }
      const key = pointer(path);
      seen.add(key);
      rows.push({ original, translation: typeof current === 'string' ? current : '', note: hint, key, file: target, language, source });
    };
    if (origin?.plural && issue.path.length === 1) {
      const forms = pluralForms(targetText, issue.path[0]);
      if (!forms) left++;
      else for (const { index, examples: found } of forms) row([...issue.path, 'msgstr[' + index + ']'], origin.items.get(found[0] === 1 && found.length === 1 ? 'one' : 'other').value, found.length ? numbers(found) : '');
      continue;
    }
    // A setting such as 0 or false beside the texts.
    if (origin && typeof origin.value !== 'string') { left++; continue; }
    const hint = note(issue, origin?.value ?? '', options);
    row(issue.path, origin?.value, issue.code === 'plural' && options.locale ? [numbers(examples(options.locale, issue.category, /ordinal/.test(issue.path.at(-1)))), hint].filter(Boolean).join('. ') : hint);
  }
  return { rows, left };
}

/** An Excel file with these rows, as the parts of a file. */
export const toSheet = (rows, language, date) => writeSheet([HEAD, ...rows.map(row => [row.original, row.translation, row.note, row.key, row.file, row.language])], COLUMNS, language, date);

/** The rows of a file that came back. Columns may have moved, and other ones are ignored. */
export async function fromSheet(data) {
  for (const sheet of await readSheets(data)) {
    const top = sheet.findIndex(row => row.some(text => text.trim() === 'Key') && row.some(text => text.trim() === 'Translation'));
    if (top < 0) continue;
    const columns = HEAD.map(name => sheet[top].findIndex(text => text.trim() === name));
    if ([0, 1, 3, 4, 5].some(i => columns[i] < 0)) continue;
    const cell = (row, i) => row[columns[i]] ?? '';
    return sheet.slice(top + 1).map((row, i) => ({ line: top + i + 2, original: cell(row, 0), translation: cell(row, 1), key: cell(row, 3), file: cell(row, 4), language: cell(row, 5) })).filter(row => row.key);
  }
  throw new Error('no columns named Original, Translation, Key, File and Language');
}

// Excel and Google Sheets change line ends.
const lines = text => text.replace(/\r\n?/g, '\n');

// "/items/0" is a number in a list and a name in an object.
function pathOf(key, ...trees) {
  let nodes = trees;
  return key.split('/').slice(1).map(part => {
    const name = part.replaceAll('~1', '/').replaceAll('~0', '~'), number = /^\d+$/.test(name) && nodes.some(node => node?.type === 'array') ? Number(name) : name;
    nodes = nodes.map(node => node?.items?.get(number));
    return number;
  });
}

/**
 * Put translated rows into the files. "pairs" are the files of the project, and read(path) gives a text or undefined.
 * Returns { files: Map of path → text, done, same, refused: [{ line, key, reason, code or issue }] }. Texts that break a variable are refused.
 */
export function applyRows(rows, pairs, read, syntax = 'auto') {
  const files = new Map(), refused = [], count = { done: 0, same: 0 }, known = new Map(pairs.map(pair => [pair.target + '\0' + labelOf(pair), pair])), groups = new Map();
  for (const row of rows) {
    if (!row.translation.trim()) count.same++;
    else if (!known.has(row.file + '\0' + row.language)) refused.push({ line: row.line, key: row.key, reason: 'this project has no file ' + row.file + ' for ' + row.language, code: 'file' });
    else groups.set(row.file, [...groups.get(row.file) ?? [], row]);
  }
  for (const [file, group] of groups) {
    const broken = new Map();
    // A look at the whole file for each text would take minutes, so write them all and start again without the bad ones.
    for (;;) {
      const result = applyTo(file, group.filter(row => !broken.has(row)), known, read, syntax), before = broken.size;
      for (const [row, issue, reason] of result.broken) broken.set(row, { line: row.line, key: row.key, reason, issue });
      if (broken.size > before) continue;
      if (result.done) files.set(file, result.text);
      count.done += result.done;
      count.same += result.same;
      refused.push(...result.refused, ...broken.values());
      break;
    }
  }
  return { files, ...count, refused: refused.sort((a, b) => a.line - b.line) };
}

function applyTo(file, rows, known, read, syntax) {
  const refused = [], broken = [], written = new Map(), trees = new Map();
  let text = read(file), done = 0, same = 0;
  const sources = new Map(), sourceOf = path => { if (!sources.has(path)) sources.set(path, read(path)); return sources.get(path); };
  // Texts of one language that follow each other are written together.
  let waiting = [], last;
  const flush = () => {
    if (!waiting.length) return;
    const { own, base, options, language } = last, start = text ?? (options.format === 'yaml' ? '' : emptyCatalog[options.targetFormat] + '\n'), result = writeAll(own ? undefined : base, start, options, waiting.map(({ path, value }) => [path, value]));
    for (const [i, { row, key, value, refuse }] of waiting.entries()) {
      const error = result.failed.get(i);
      if (!error) {
        if (!written.has(language)) written.set(language, { base: own ? undefined : base, options, rows: new Map() });
        written.get(language).rows.set(key, { row, value });
        done++;
      } else if (error instanceof ManualEdit || error.message === 'array-order' || error.message === 'edit-failed') refuse('has to be written by hand', 'manual');
      else if (error instanceof CatalogError) refuse('the file cannot be read, ' + error.message, 'read');
      else throw error;
    }
    if (result.failed.size < waiting.length) text = result.text;
    waiting = [];
  };
  for (const row of rows) {
    const { line, original, translation, key, language } = row, refuse = (reason, code) => refused.push({ line, key, reason, code });
    const pair = known.get(file + '\0' + language), format = formatOf(pair.source), own = pair.source === file;
    const options = { format, targetFormat: formatOf(file), syntax, locale: localeOf(pair.locale ?? file), sourceLocale: localeOf(pair.sourceLocale ?? pair.source) };
    if (last && last.language !== language) flush();
    const before = text ?? (format === 'yaml' ? '' : emptyCatalog[options.targetFormat] + '\n'), base = own ? before : sourceOf(pair.source);
    try {
      // Each row has its own text, so the first look at the files is enough.
      if (!trees.has(language)) trees.set(language, readPair(base, before, options));
      const [from, to] = trees.get(language), path = pathOf(key, from, to), old = at(to, path)?.value;
      if (old !== undefined && lines(old) === lines(translation)) { same++; continue; }
      const model = at(from, path) ?? modelOf(from, path);
      if (!model) { refuse('the original text is gone', 'gone'); continue; }
      const texts = model.items ? [...model.items.values()].map(node => node.value) : [model.value];
      if (!texts.some(text => typeof text === 'string' && lines(text) === lines(original))) { refuse('the original text changed since the export', 'changed'); continue; }
      // Keep the line ends of the original.
      const value = texts.some(text => text?.includes('\r\n')) ? lines(translation).replaceAll('\n', '\r\n') : lines(translation);
      last = { own, base, options, language };
      waiting.push({ row, key, path, value, refuse });
    } catch (error) {
      if (error instanceof ManualEdit || error.message === 'array-order' || error.message === 'edit-failed') refuse('has to be written by hand', 'manual');
      else if (error instanceof CatalogError) refuse('the file cannot be read, ' + error.message, 'read');
      else throw error;
    }
  }
  flush();
  for (const { base = text, options, rows } of written.values()) for (const issue of check(base, text, options).issues) {
    const found = issue.severity === 'error' && issue.code !== 'duplicate' && rows.get(issue.pointer);
    if (found) broken.push([found.row, issue, note(issue, found.value, options) || issue.code]);
  }
  return { text, done, same, refused, broken };
}

// "item_few" belongs to "item_other", and "msgstr[1]" to its entry.
function modelOf(tree, path) {
  const parent = at(tree, path.slice(0, -1)), last = String(path.at(-1));
  if (parent?.plural || (parent && !parent.items)) return parent;
  return parent?.items?.get(last.replace(/(?:zero|one|two|few|many)$/, 'other'));
}
