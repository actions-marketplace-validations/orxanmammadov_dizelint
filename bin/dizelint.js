#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, posix, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { check, CatalogError, countMessages, emptyCatalog, formatOf, localeOf, pointer, readPair, repeats, rules, syntaxes } from '../lib/check.js';
import { absentFile, discover } from '../lib/discover.js';
import { fixAll } from '../lib/fix.js';
import { ManualEdit, removeExtra } from '../lib/write.js';
import { summarize, toMarkdown, toTable } from '../lib/summary.js';
import { ignoring, parseConfig } from '../lib/config.js';
import { baseline, identity } from '../lib/baseline.js';
import { openPast } from '../lib/against.js';
import { applyRows, fromSheet, labelOf, rowsFor, toSheet } from '../lib/exchange.js';
import { reusable } from '../lib/reuse.js';
import { hasOriginals } from '../lib/pairs.js';
import { ownPairs } from '../lib/originals.js';
import { decode, encode } from '../lib/encoding.js';
import { giversIn, isIntl, namesOf } from '../lib/intl.js';
import { importsOf, readPassed } from '../lib/passed.js';
import { giversOfHooks, groupsOf, locate, movable, moveTo, hooked, ofSystem, pathFor, pathIn, readKeys, twoSided, withoutColon, renamable, renameCode, renameIn, spellings } from '../lib/rename.js';
import { hardcodedIssues, readCodeTogether, readFilesTogether, readHardcoded } from '../lib/code.js';
import { correct } from '../lib/rewrite.js';
import { describeUse } from '../lib/given.js';
import { keeping, readSources } from '../lib/usage.js';
import { question, readAnswer } from '../lib/meaning.js';
import { spawnSync } from 'node:child_process';
import { lastUses } from '../lib/evidence.js';
import { countTranslations, findUnused, mostUnused, removeFromSource, removeFromTarget } from '../lib/unused.js';
import { codeFolders, findFolders, overview, setupReport, toBaseline, usesGitHub, usesGitLab, workflow, workflowPath } from '../lib/start.js';
import { gitlabJob, toGitLab } from '../lib/gitlab.js';
import { excerpts, findOutdated, groupOutdated } from '../lib/history.js';

const help = [
  'dizelint                                         Find the translations here and show what is broken',
  'dizelint init [FOLDER ...]                       Set up a check for every pull request',
  'dizelint unused [--remove]                       List texts that no code uses, or remove them in every language',
  'dizelint hardcoded [--fix]                       List texts that are written in the code, or use the key they already have',
  'dizelint rename OLD.KEY NEW.KEY                  Rename a key in every language and in the code',
  'dizelint fill [LANGUAGE ...]                     Translate missing texts that the project has translated in another place',
  'dizelint export [LANGUAGE ...]                   Write the texts that need a translator to an Excel file per language',
  'dizelint import FILE.xlsx [FILE2 ...]            Put the translated texts of these files into the project',
  'dizelint accept                                  Add all current findings to the known ones (baseline)',
  'dizelint [options] SOURCE TARGET [TARGET2 ...]    JSON, ARB, JS, TS, PHP, .strings, .properties, .resx, XML or YAML files',
  'dizelint [options] FILE.po                       Files with their original texts: .po, .xliff, .xcstrings',
  'dizelint [options] FOLDER [FOLDER2 ...]',
  'dizelint [options] FILE                          One of the files in such a folder, without the findings in the others',
  '  --source-language TAG        Language to compare with in folders (default en)',
  '  --ignore PATTERN             Skip paths in folders, repeatable (* and ** allowed)',
  '  --config FILE                Settings (default dizelint.config.json, if present)',
  '  --syntax auto|simple|icu|laravel  Select message syntax (default auto)',
  '  --locale TAG                 Target language for plural keys (default from file name)',
  '  --only RULE[,RULE...]        Filter by ' + rules.join(', '),
  '  --against BRANCH|COMMIT      Only findings that this branch or commit does not have',
  '  --baseline REPORT.json       Ignore findings in a previous JSON report',
  '  --format text|json|github|gitlab|table|markdown  Findings, or a table of languages (default text)',
  '  --fix                        Correct renamed variables in translations',
  '  --prune                      Remove keys that neither the source nor the code has',
  '  --sure                       With "unused", only texts that were clearly left behind',
  '  --code FOLDER|FILE           Report keys that this code uses and the source lacks, repeatable',
  '                               (--prune reads the current folder without it, "none" reads nothing)',
  '  --keep PATTERN               Never remove these keys, as in "errors.*", repeatable',
  '  --outdated                   Find translations of source texts that changed later (reads the Git history)',
  '  --since BRANCH|COMMIT        With --outdated, only source texts that changed after it',
  '  --judge COMMAND              With --outdated, let a language model decide whether the meaning changed',
  '                               (the question goes to its standard input, as in --judge "ollama run llama3.2")',
  '  --strict                     Fail on warnings too',
  '  -v, --version                Show the version',
  '  -h, --help                   Show help',
  'Exit 0 = clean or warnings only, 1 = findings, 2 = input/usage error.'
].join('\n');

const clean = value => String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');
function escapeData(value) {
  return clean(value).replaceAll('%', '%25');
}
function escapeFile(value) {
  return escapeData(value).replaceAll(':', '%3A').replaceAll(',', '%2C');
}
// Rules for texts that are broken, not for work that is still to do.
const broken = 'duplicate,type,placeholder,icu,tag,number,opposite,foreign,link';
const version = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

function describe(issue) {
  if (issue.absent) return 'translation file does not exist';
  if (issue.quoted) return issue.missing.join(', ') + " is switched off by a single ', write '' instead";
  if (issue.fuzzy) return 'marked as fuzzy, so gettext leaves it out';
  if (['placeholder', 'tag'].includes(issue.code)) {
    const parts = [];
    if (issue.missing.length) parts.push('expected ' + issue.missing.join(', '));
    if (issue.unexpected.length) parts.push('unexpected ' + issue.unexpected.join(', '));
    return parts.join(' / ');
  }
  if (issue.code === 'foreign') return issue.unexpected.map(word => JSON.stringify(word)).join(', ') + (issue.unexpected.length === 1 ? ' is' : ' are') + ' in the letters of another language';
  if (issue.code === 'link') return issue.unexpected.join(', ') + ' is not a link any more, because of a space or another sign in it';
  if (issue.code === 'opposite') return JSON.stringify(issue.own) + ' and ' + JSON.stringify(issue.opposite) + ' have the same translation';
  if (issue.code === 'number') return 'the original says ' + issue.missing.join(', ') + ', the translation ' + issue.unexpected.join(', ');
  if (issue.code === 'plural') return 'this language also needs the "' + issue.category + '" form';
  if (issue.code === 'type') return 'expected ' + issue.sourceType + ', found ' + issue.targetType;
  if (issue.code === 'icu') return issue.side + ' — ' + issue.detail;
  if (issue.code === 'outdated') return 'translated when the source said ' + JSON.stringify(issue.before);
  if (issue.code === 'undefined' || issue.code === 'unfilled' || issue.code === 'hardcoded') return describeUse(issue);
  return { duplicate: 'key appears twice, the text on line ' + issue.firstLine + ' is lost', blank: 'empty translation', untranslated: 'same text as the source', missing: 'key absent from target', extra: 'key absent from source' }[issue.code];
}

function formatFor(source, target) {
  const format = formatOf(source);
  if (format !== formatOf(target)) throw new Error('Cannot compare ' + source + ' with ' + target + ', the formats differ');
  return format;
}

function isFile(path) {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

function isFolder(path) {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

function findPairs(paths, values, read) {
  const folders = paths.filter(isFolder);
  if (!folders.length) {
    if (paths.length && paths.every(path => hasOriginals(path) && isFile(path))) {
      const { pairs, skipped } = ownPairs(paths.map(path => [path, read(path)]), values['source-language']);
      if (skipped.length) throw new Error(skipped.map(([path, reason]) => path + ' — ' + reason).join('\n'));
      if (!pairs.length) throw new Error('No translations in ' + paths.join(', ') + '. The language comes from the path, or from the head of the file');
      return pairs;
    }
    if (paths.length < 2) throw new Error(paths.length && !statSync(paths[0], { throwIfNoEntry: false }) ? 'Cannot find ' + paths[0] : help);
    if (values['source-language'] !== undefined) throw new Error('--source-language needs a folder');
    const [source, ...targets] = paths;
    return targets.map(target => ({ source, target }));
  }
  if (folders.length < paths.length) throw new Error('Use either folders or files, not both');
  if (values.locale !== undefined) throw new Error('--locale needs files. Folders take the language from each path');
  const found = folders.map(folder => discover(folder, values['source-language'], { ignored: ignoring(values.ignore) }));
  for (const { file, reason } of found.flatMap(f => f.skipped)) console.error('DizeLint — skipped ' + clean(file) + ', ' + reason);
  const pairs = found.flatMap(f => f.pairs);
  return [...new Map(pairs.map(pair => [[pair.source, pair.target, pair.source === pair.target && pair.locale].join('\0'), pair])).values()];
}

// The languages beside one file. Its folder is the closest one that holds them all.
function findBeside(file, values) {
  const path = (relative('.', resolve(file)) || file).split(sep).join('/');
  let folder = posix.dirname(path);
  for (let i = 0; i < 4; i++, folder = posix.dirname(folder)) {
    let pairs = [];
    try { ({ pairs } = discover(folder, values['source-language'], { ignored: ignoring(values.ignore) })); } catch { /* no translations here */ }
    pairs = pairs.map(pair => ({ ...pair, source: posix.normalize(pair.source), target: posix.normalize(pair.target) }));
    const own = pairs.filter(pair => pair.target === path && pair.source !== path), others = pairs.filter(pair => pair.source === path && !pair.absent);
    if (own.length || others.length) return own.length ? { pairs: own } : { pairs: others, original: true };
    if (folder === '.' || folder === '/' || folder.endsWith('..')) break;
  }
  throw new Error('No translations beside ' + file + '. Name the file to compare with too, as in "dizelint en.json tr.json"');
}

// Ask a program about the meaning of each change, once for all languages. Returns the changes that mean the same.
function judge(command, issues) {
  const key = ({ before, after }) => JSON.stringify([before, after]);
  const changes = [...new Map(issues.map(issue => [key(issue), issue])).values()], same = new Set();
  for (let start = 0; start < changes.length; start += 40) {
    const part = changes.slice(start, start + 40);
    const { status, stdout, error } = spawnSync(command, { shell: true, input: question(part), encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 2 ** 26 });
    if (error || status !== 0) throw new Error('--judge failed, ' + (error?.message ?? 'exit code ' + status));
    const answers = readAnswer(stdout, part.length);
    if (!answers.size) throw new Error('--judge gave no answer such as "1: same"');
    for (const [index, equal] of answers) if (equal) same.add(key(part[index]));
    if (answers.size < part.length) console.error('DizeLint — no answer for ' + (part.length - answers.size) + ' texts, they stay in the list');
  }
  return issue => same.has(key(issue));
}

// List the texts that nothing uses, or take them out of every language.
async function unused(pairs, values, config, read, encodings, own) {
  if (!['text', 'json'].includes(values.format)) throw new Error('"unused" knows the formats text and json');
  if (values.code?.includes('none')) throw new Error('"unused" needs the code');
  const paths = [...new Set(pairs.map(pair => pair.source))], sources = paths.map(path => [path, read(path)]);
  // Another part of the project can use a text too, so "code" in the settings does not limit this.
  const uses = await readCodeTogether(values.code ?? ['.'], { skip: [...pairs.flatMap(pair => [pair.source, pair.target]), ...own, 'dizelint.baseline.json'].filter(Boolean), catalogs: sources.map(([, text]) => text), keep: keeping([...config.keep ?? [], ...values.keep ?? []]) });
  if (uses.large.length) console.error('DizeLint — not read, over 1 MB: ' + clean(uses.large.slice(0, 5).join(', ')) + (uses.large.length > 5 ? ', …' : ''));
  if (!uses.size) throw new Error('No code found here. Run it in the main folder of the project');
  const optionsOf = pair => ({ format: formatOf(pair.source), syntax: values.syntax, locale: pair.locale ?? localeOf(pair.target), sourceLocale: values['source-language'] ?? localeOf(pair.source) });
  const trees = readSources(paths, read), n = value => value.toLocaleString('en');
  if (!trees.length) throw new Error('"unused" has nothing to do for these files. Django, Angular and other tools collect the texts from the code themselves');
  let found = trees.map(([path, node]) => findUnused(path, node, uses));
  const total = found.reduce((sum, one) => sum + one.total, 0), all = found.reduce((sum, one) => sum + one.texts.length, 0);
  if (mostUnused(found)) throw new Error('The code here uses only ' + n(total - all) + ' of ' + n(total) + ' texts, so the rest of it is probably in another folder or project. Name it with --code, once for each folder');
  // Did the code use them once? Then they were left behind.
  const entries = values.remove && !values.sure ? [] : found.flatMap(({ source, texts }) => texts.map(({ path }) => [path, source]));
  if (entries.length > 0) console.error('DizeLint — looking for them in the Git history');
  const past = await lastUses(entries, { catalogs: pairs.flatMap(pair => [pair.source, pair.target]) });
  // Android asks for a text by its name only with getIdentifier(), so without that nothing else can.
  const closed = path => /\.xml$/i.test(path) && !uses.places.some(({ text }) => text.startsWith('getIdentifier'));
  const last = new Map([...past.found].map(([[path, source], use]) => [JSON.stringify([source, path]), use])), lastOf = (path, source) => last.get(JSON.stringify([source, path]));
  if (values.sure) {
    if (!past.complete && !last.size && entries.some(([, source]) => !closed(source))) throw new Error('--sure needs the Git history, and it could not be read');
    found = trees.map(([path, node]) => findUnused(path, node, uses, (path, source) => lastOf(path, source) || closed(source)));
  }
  if (!past.complete) console.error('DizeLint — the Git history is not complete here, so it cannot tell for every text whether the code used it once');
  const count = found.reduce((sum, one) => sum + one.texts.length, 0);
  let translations = 0;
  const languages = new Set();
  for (const pair of pairs) {
    const { whole } = found.find(one => one.source === pair.source) ?? {};
    if (!whole?.length || !isFile(pair.target)) continue;
    try {
      const own = countTranslations(readPair(read(pair.source), read(pair.target), optionsOf(pair))[1], whole);
      translations += own;
      if (own) languages.add(pair.locale ?? localeOf(pair.target) ?? pair.target);
    } catch (error) { if (!(error instanceof CatalogError)) throw error; }
  }
  if (values.format === 'json') console.log(JSON.stringify(found.map(({ source, total, texts }) => ({ source, checked: total, unused: texts.map(({ path, line, value }) => ({ path, pointer: pointer(path), line, text: value, lastUse: lastOf(path, source) ?? null })) })), null, 2));
  else if (!values.remove) {
    const show = (source, { path, line, value }, use) => console.log('  ' + clean(source + ':' + line + '  ' + path.join('.')) + (value && value !== path.at(-1) ? '  ' + JSON.stringify(value.length > 60 ? value.slice(0, 59) + '…' : value) : '') + (use ? '\n      until ' + use.date + ', ' + use.commit + ' ' + clean(use.file) : ''));
    const list = found.flatMap(({ source, texts }) => texts.map(text => [source, text, lastOf(text.path, source)])), left = list.filter(([,, use]) => use), shut = list.filter(([source,, use]) => !use && closed(source)), never = list.filter(([source,, use]) => !use && !closed(source)), sure = left.length + shut.length;
    if (left.length) console.log('The code used these once and stopped:');
    for (const entry of left) show(...entry);
    if (shut.length) console.log((left.length ? '\n' : '') + 'The code never used these, and it asks for no text by a name from elsewhere:');
    for (const entry of shut) show(...entry);
    if (never.length) console.log((sure ? '\n' : '') + 'No use found in the code or its history, so something else may ask for these:');
    for (const entry of never) show(...entry);
    if (never.length && uses.places.length) {
      // Values such as "res.msg" are the most likely to come from a server.
      const outside = ({ text }) => /\b(?:res|resp|response|err|error|e|data|result|message|msg|notification|code|status|reason)\b(?!\()/i.test(text.slice(text.search(/[({]/))) ? 0 : 1;
      const places = [...uses.places].sort((a, b) => outside(a) - outside(b)), first = places.slice(0, 8);
      console.log('\nIf something else asks for them, it is most likely here, where the key is a value:');
      for (const { file, line, text } of first) console.log('  ' + clean(file + ':' + line + '  ' + (text.length > 70 ? text.slice(0, 69) + '…' : text)) + ')'.repeat(text.includes('(') && !text.includes('={') ? 1 : 0));
      if (places.length > first.length) console.log('  … and ' + n(places.length - first.length) + ' more');
    }
    console.log((count ? '\n' : '') + 'DizeLint · ' + n(count) + ' of ' + n(total) + ' texts are not used by the code' + (translations ? ', with ' + n(translations) + ' translations in ' + (languages.size === 1 ? '1 language' : languages.size + ' languages') : ''));
    if (count) console.log('\nLook through the list first. A text can also be requested by a server or a database.\n  --keep "errors.*"  protects texts that are used elsewhere, also as "keep" in dizelint.config.json\n  --remove           takes the listed texts out of every language' + (sure && never.length ? '\n  --remove --sure    takes out only the ' + n(sure) + ' that were clearly left behind' : ''));
  }
  if (!values.remove) return values.strict && count ? 1 : 0;
  let files = 0;
  const byHand = [];
  const save = (path, before, after) => { if (after !== before) { writeFileSync(path, encode(after, encodings.get(path))); files++; } };
  for (const { source, whole } of found) {
    if (!whole.length) continue;
    const before = read(source), targets = pairs.filter(pair => pair.source === source);
    const locale = localeOf(source), result = removeFromSource(before, { format: formatOf(source), syntax: values.syntax, locale, sourceLocale: locale }, whole);
    if (result.left.length) byHand.push(source + ' ' + result.left.map(path => path.join('.')).join(', '));
    for (const pair of targets) {
      // One file with all languages is done already.
      if (pair.target === source || !isFile(pair.target)) continue;
      const text = read(pair.target);
      try {
        const own = removeFromTarget(result.text, text, optionsOf(pair), result.removed);
        if (own.left) byHand.push(pair.target + ' ' + own.left + (own.left === 1 ? ' text' : ' texts'));
        save(pair.target, text, own.text);
      } catch (error) { if (!(error instanceof CatalogError)) throw error; console.error('DizeLint — ' + clean(pair.target) + ' stays as it is, ' + clean(error.message)); }
    }
    save(source, before, result.text);
  }
  console.error('DizeLint — removed ' + n(count) + ' texts from ' + files + ' files' + '. Review the difference before you commit');
  for (const place of byHand) console.error('DizeLint — remove by hand in ' + clean(place));
  return 0;
}

// Ask for the key instead of the text, where that is certain. Returns the texts that are left.
function fixHardcoded(texts, catalog, pairs, read, encodings) {
  const done = new Set(), translations = pairs.flatMap(pair => {
    if (!isFile(pair.target)) return [];
    const locale = pair.locale ?? localeOf(pair.target);
    try { return [[pair.source, locale ?? pair.target, readPair(read(pair.source), read(pair.target), { format: formatOf(pair.source), locale, sourceLocale: localeOf(pair.source) })[1]]]; }
    catch (error) { if (!(error instanceof CatalogError)) throw error; return []; }
  });
  const files = correct(texts, catalog, translations, read);
  for (const { file, text, done: list } of files) {
    writeFileSync(file, encode(text, encodings.get(file)));
    for (const { text, key } of list) { done.add(text); console.error('DizeLint — ' + clean(text.file + ':' + text.line) + '  ' + JSON.stringify(clean(text.text)) + ' uses ' + clean(key) + ' now'); }
  }
  console.error('DizeLint — ' + (done.size ? 'corrected ' + done.size + (done.size === 1 ? ' text' : ' texts') + ' in ' + files.length + (files.length === 1 ? ' file' : ' files') + '. Look at each one before you commit, as a key can mean something else in another place' : 'nothing to correct automatically'));
  return texts.filter(text => !done.has(text));
}

// Give a key another name, in every language and in the code. All or nothing.
async function rename(pairs, names, values, read, encodings, own) {
  if (names.length !== 2) throw new Error('Name the old and the new key, as in "dizelint rename cart.title basket.title"');
  const [old, now] = names;
  if (!/^[\p{L}\p{N}_-]+(?:[.:/][\p{L}\p{N}_-]+)*$/u.test(now)) throw new Error('A key such as ' + now + ' has to be written by hand');
  if (old === now) throw new Error('Both keys are the same');
  if (values.code?.includes('none')) throw new Error('"rename" needs the code');
  const paths = [...new Set(pairs.map(pair => pair.source))], sources = [...readSources(paths.filter(renamable), read), ...readKeys(paths.filter(twoSided), read)], found = locate(sources, old);
  if (!found.length) throw new Error('No text has the key ' + old + (paths.some(path => twoSided(path) && !sources.some(([name]) => name === path)) ? '. Some .po files have the original texts in place of keys, and another one would change what people read' : ''));
  // Apple keeps the plural forms of a text in a second file.
  const apple = found.every(one => /\.strings(?:dict)?$/i.test(one.source) && one.source.replace(/\.\w+$/, '') === found[0].source.replace(/\.\w+$/, ''));
  // Without a file for the original language, each language stands for itself.
  const locales = found.map(one => twoSided(one.source) && pairs.find(pair => pair.source === one.source && pair.target === one.source)?.locale), equal = locales.every(Boolean) && new Set(locales).size === locales.length;
  if (found.length > 1 && !apple && !equal) {
    const files = found.map(one => one.source.split('/').at(-1).replace(/\.\w+$/, '')), single = new Set(files).size === files.length;
    // The folder that holds a language and its translations.
    let folder = dirname(found[0].source);
    while (folder !== '.' && !pairs.some(pair => pair.source === found[0].source && pair.target !== pair.source && pair.target.startsWith(folder + '/'))) folder = dirname(folder);
    throw new Error(old + ' is in ' + found.map(one => one.source).join(' and ') + '. ' + (single ? 'Name one of them, as in "' + files[0] + '.' + old + '"' : 'Name the folder of one of them behind the keys, as in "dizelint rename ' + old + ' ' + now + ' ' + folder + '"'));
  }
  const [place] = found, { source, path, space } = place;
  if (ofSystem(source)) throw new Error('iOS asks for the keys in ' + source + ' itself, so they cannot change');
  if (/%/.test(old)) throw new Error('The code builds the key ' + old + ' from values, so it has to be changed by hand');
  // "shop:title" is the text "title" in the file "shop" beside this one.
  let other, start = space;
  if (!(space && now.startsWith(space))) for (const [name] of sources) {
    const own = name !== source && dirname(name) === dirname(source) && movable(name) && formatOf(name) === formatOf(source) && (space ? [':', '.', '/'] : [':']).map(sign => name.split('/').at(-1).replace(/\.\w+$/, '') + sign).find(text => now.startsWith(text));
    if (own) [other, start] = [name, own];
  }
  if (!other && space && !now.startsWith(space)) throw new Error('The text is in ' + source + ', so the new key has to start with ' + space + ' or with the name of another file in ' + dirname(source));
  const texts = new Map(), encoded = new Map();
  const target = other ? pathIn(sources.find(([name]) => name === other)[1], now.slice(start.length)) : pathFor(path, now.slice(space.length));
  const beside = new Map(pairs.filter(pair => pair.source === other).map(pair => [labelOf(pair), pair])), wanted = new Set(found.map(one => one.source));
  for (const pair of [...[...wanted].map(source => ({ source, target: source })), ...pairs.filter(pair => wanted.has(pair.source) && !pair.absent)]) {
    const { source } = pair;
    if (texts.has(pair.target)) continue;
    const before = read(pair.target), locale = pair.locale ?? localeOf(pair.target);
    try {
      const options = { format: formatFor(source, pair.target), syntax: values.syntax, locale, sourceLocale: locale };
      if (other) {
        const file = pair.target === source ? other : beside.get(labelOf(pair))?.target, here = file !== undefined && isFile(file);
        const moved = moveTo(before, here ? read(file) : emptyCatalog[options.format] + '\n', pair.target === source ? undefined : texts.get(other), options, path, target);
        if (!moved) continue;
        if (file === undefined) throw new ManualEdit('there is no ' + other + ' in this language');
        for (const [name, text] of [[pair.target, moved[0]], [file, moved[1]]]) { texts.set(name, text); encoded.set(name, true); }
        continue;
      }
      const after = renameIn(before, options, path, target);
      if (after !== null) { texts.set(pair.target, after); encoded.set(pair.target, true); }
    } catch (error) {
      if (!(error instanceof ManualEdit || error instanceof CatalogError)) throw error;
      throw new Error(pair.target + ' — ' + (error instanceof CatalogError ? error.line + ' ' + error.detail : error.message) + '. Nothing was changed');
    }
  }
  if (apple && locate(sources.filter(([name]) => name.replace(/\.\w+$/, '') === source.replace(/\.\w+$/, '')), now).length) throw new Error(now + ' is there already. Nothing was changed');
  const files = texts.size, alone = !space || locate(sources.filter(([name]) => !wanted.has(name)), path.join('.')).length === 0;
  const spelled = spellings(place, target, alone, other), changed = [], left = [], strange = [];
  const languages = [source, ...pairs.filter(pair => pair.source === source).map(pair => pair.target)];
  // Files with useTranslation() wait until it is known how the project writes its keys.
  const waiting = [], order = new Map();
  const groups = groupsOf(source, pairs.find(pair => pair.source === source && pair.target !== source)?.target, other);
  let colon = true, intl = false, i18next = false, passed = new Map();
  const asked = new Map(), modules = new Map();
  // With next-intl, a function can get "t" from a file that knows its group.
  const asks = new RegExp('(?<![\\w$.])t(?:[A-Z]\\w*)?(?:\\.\\w+)?\\(\\s*["\'`](?:' + path.map((_, i) => path.slice(i).join('\\.')).join('|') + ')');
  const look = (file, before) => {
    const result = renameCode(file, before, spelled, { format: formatOf(source), path, source, files: languages, node: sources.find(([name]) => name === source)[1], other, colon, intl, i18next, groups, passed: passed.get(file) }, target);
    if (result.open?.size) asked.set(file, result.open);
    if (before.includes('\ufffd') && result.changed.length) { strange.push(...result.changed.map(({ line }) => [file, line])); return; }
    if (result.changed.length) texts.set(file, result.text);
    changed.push(...result.changed.map(one => [file, one.line, one.sure]));
    left.push(...result.left.map(line => [file, line]));
  };
  await readFilesTogether(values.code ?? ['.'], { skip: [...pairs.flatMap(pair => [pair.source, pair.target]), ...own].filter(Boolean) }, (file, before) => {
    order.set(file, order.size);
    if (/\.[cm]?[jt]sx?$/i.test(file) && !/\.(?:test|spec|stories)\.\w+$|(?:^|\/)(?:__tests__|__mocks__|tests?|e2e)\//.test(file)) modules.set(file, before);
    // A report of this tool names every key.
    if (/"pointer"\s*:/.test(before)) return;
    if (before.includes('nsSeparator') && withoutColon(before)) colon = false;
    const own = isIntl(before);
    if (own) intl = true;
    const other = hooked(before);
    if (other) i18next = true;
    if (other || own || asks.test(before)) waiting.push([file, before]);
    else look(file, before);
  });
  // A component can get "t" from another one, and the names of its texts from a file beside it.
  const asking = waiting.filter(([file, before]) => modules.has(file) && asks.test(before)).map(([file]) => file);
  if (intl) passed = readPassed(modules, asking, giversIn);
  else if (i18next) passed = readPassed(modules, asking, giversOfHooks);
  for (const [file, before] of waiting) look(file, before);
  if (asked.size) {
    const plain = file => file.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, ''), imports = new Map([...modules].map(([file, text]) => [file, importsOf(text).map(plain)]));
    const uses = (file, other) => imports.get(file)?.some(path => path && ('/' + plain(other)).endsWith('/' + path.replace(/^(?:\.\.?\/)+/, '')));
    for (const [file, names] of asked) for (const [other, text] of modules) if (other !== file && [...names].some(name => text.includes(name)) && (uses(file, other) || uses(other, file)))
      for (const name of names) for (const index of namesOf(text, name)) left.push([other, text.slice(0, index).split('\n').length]);
  }
  for (const list of [changed, left, strange]) list.sort((a, b) => order.get(a[0]) - order.get(b[0]));
  // A language may not have the other file yet.
  for (const file of texts.keys()) mkdirSync(dirname(file), { recursive: true });
  for (const [file, text] of texts) writeFileSync(file, encoded.has(file) ? encode(text, encodings.get(file)) : text);
  const n = (value, one, many) => value.toLocaleString('en') + ' ' + (value === 1 ? one : many), show = (places, most = 20) => {
    // One line can name the key twice.
    const list = [...new Map(places.map(place => [place[0] + ':' + place[1], place])).values()];
    for (const [file, line] of list.slice(0, most)) console.log('  ' + clean(file + ':' + line));
    if (list.length > most) console.log('  … and ' + (list.length - most) + ' more');
  };
  const sure = changed.filter(([,, sure]) => sure), unsure = changed.filter(([,, sure]) => !sure), open = [...left, ...strange];
  console.log(clean(old) + ' is ' + clean(now) + ' now, in ' + n(files, 'language file', 'language files') + ' and ' + n(changed.length, 'place', 'places') + ' in the code.');
  if (sure.length) show(sure);
  if (unsure.length) { console.log('\nChanged too, but not in a call that translates. Make sure that they mean this text:'); show(unsure); }
  if (open.length) { console.log('\nNot changed. Look at these, as they may ask for the old key:'); show(open, 500); }
  if ([...encoded.keys()].some(file => /\.po$/i.test(file))) console.log('\nCompile the .mo files again, as the program reads them and not the .po files.');
  if (!changed.length && !open.length) console.log('The code does not name this key. If another project does, change it there.');
  return 0;
}

// The languages that these names mean, or all of them.
function languagesOf(pairs, wanted) {
  const same = (a, b) => a.toLowerCase().replaceAll('_', '-') === b.toLowerCase().replaceAll('_', '-'), labels = [...new Set(pairs.map(labelOf))].sort();
  // "he" also means "he-IL", when that is the only one.
  wanted = wanted.map(name => {
    const near = labels.filter(label => label.toLowerCase().split(/[-_]/)[0] === name.toLowerCase());
    return !labels.some(label => same(label, name)) && near.length === 1 ? near[0] : name;
  });
  const unknown = wanted.find(name => !labels.some(label => same(label, name)));
  if (unknown !== undefined) throw new Error('No language ' + unknown + ' here. There ' + (labels.length === 1 ? 'is ' : 'are ') + labels.join(', '));
  return labels.filter(label => !wanted.length || wanted.some(name => same(name, label)));
}

// Use a translation again where the same text is missing.
function fill(pairs, wanted, values, read, encodings) {
  const labels = languagesOf(pairs, wanted), n = value => value.toLocaleString('en') + (value === 1 ? ' text' : ' texts'), quote = text => JSON.stringify(clean(text.length > 60 ? text.slice(0, 59) + '…' : text));
  const texts = new Map(), current = path => texts.get(path) ?? read(path), problems = new Set();
  let total = 0;
  for (const label of labels) {
    const own = pairs.filter(pair => labelOf(pair) === label && !pair.absent), files = [];
    for (const { source, target, locale, sourceLocale } of own) {
      try {
        const options = { format: formatFor(source, target), syntax: values.syntax, sourceLocale: localeOf(sourceLocale ?? source), locale: localeOf(locale ?? target) };
        const sourceText = current(source), targetText = current(target);
        files.push({ source, target, sourceText, targetText, options, issues: check(sourceText, targetText, options).issues });
      } catch (error) {
        if (!(error instanceof CatalogError)) throw error;
        problems.add((error.side === 'source' ? source : target) + ':' + error.line + ' ' + error.detail);
      }
    }
    // One language is read at a time, so a large project needs little memory.
    const rows = reusable(files, label), { files: changed, done, refused } = applyRows(rows, own, current, values.syntax);
    for (const [file, text] of changed) texts.set(file, text);
    if (!done) continue;
    total += done;
    const left = new Set(refused.map(({ line }) => line)), shown = new Map(rows.filter(({ line }) => !left.has(line)).map(row => [row.original, row.translation]));
    console.log(label + ': ' + n(done) + ' in ' + changed.size + (changed.size === 1 ? ' file' : ' files'));
    for (const [original, translation] of [...shown].slice(0, 3)) console.log('  ' + quote(original) + ' → ' + quote(translation));
    if (shown.size > 3) console.log('  …');
  }
  for (const [file, text] of texts) writeFileSync(file, encode(text, encodings.get(file)));
  console.log(total ? '\nFilled in ' + n(total) + '. Look at the changes before you commit, as a word can need another translation in another place.' : 'Nothing to fill in. No missing text has one clear translation in another place.');
  for (const problem of problems) console.error('DizeLint — ' + clean(problem));
  return problems.size ? 2 : 0;
}

// Write an Excel file per language for the people who translate.
function exportTexts(pairs, wanted, values, history, read) {
  let problems = 0, written = 0;
  for (const label of languagesOf(pairs, wanted)) {
    const rows = [];
    let left = 0;
    for (const { source, target, locale, sourceLocale, absent } of pairs.filter(pair => labelOf(pair) === label)) {
      try {
        const options = { format: formatFor(source, target), syntax: values.syntax, sourceLocale: localeOf(sourceLocale ?? source), locale: localeOf(locale ?? target) };
        const sourceText = read(source), targetText = absent ? emptyCatalog[options.format] : read(target), { issues } = check(sourceText, targetText, options);
        if (history && !absent) issues.push(...findOutdated(source, [{ target, options }], { read, decode: (data, format) => decode(data, format).text, since: values.since }).get(options) ?? []);
        const found = rowsFor({ source, target, language: label, sourceText, targetText, options, issues });
        rows.push(...found.rows);
        left += found.left;
      } catch (error) {
        if (!(error instanceof CatalogError)) throw error;
        problems++;
        console.error('DizeLint — ' + clean((error.side === 'source' ? source : target) + ':' + error.line + ' ' + error.detail));
      }
    }
    const file = 'translations-' + label.replace(/[^\w-]+/g, '-') + '.xlsx', n = value => value.toLocaleString('en') + (value === 1 ? ' text' : ' texts');
    const more = left ? ', ' + n(left) + (left === 1 ? ' needs' : ' need') + ' a change in the file itself' : '';
    if (!rows.length) { console.log(label + ': nothing to translate' + more); continue; }
    if (existsSync(file)) throw new Error(file + ' is already here. Import it, or delete it first');
    writeFileSync(file, Buffer.concat(toSheet(rows, label)));
    written++;
    console.log(file + ': ' + n(rows.length) + more);
  }
  if (written) console.log('\nFill in the column "Translation" and run "dizelint import" with the file. Nothing else has to change.');
  return problems ? 2 : 0;
}

// Read these files again, once they are filled in.
async function importTexts(pairs, names, values, read, encodings) {
  if (!names.length) throw new Error('Name the Excel file, as in "dizelint import translations-tr.xlsx"');
  const texts = new Map(), readMaybe = path => texts.has(path) ? texts.get(path) : isFile(path) ? read(path) : undefined;
  const report = [];
  let failed = false;
  for (const name of names) {
    let rows;
    try { rows = await fromSheet(readFileSync(name)); } catch (error) { throw new Error(name + ' — ' + error.message); }
    const { files, done, same, refused } = applyRows(rows, pairs, readMaybe, values.syntax);
    for (const [file, text] of files) texts.set(file, text);
    for (const { line, key, reason } of refused) report.push('  ' + clean(name + ':' + line + '  ' + key + '  ' + reason));
    report.push(clean(name) + ': ' + done + (done === 1 ? ' text' : ' texts') + ' written to ' + files.size + (files.size === 1 ? ' file' : ' files') + ', ' + same + ' empty or unchanged' + (refused.length ? ', ' + refused.length + ' refused' : ''));
    failed ||= refused.length > 0;
  }
  for (const [file, text] of texts) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, encode(text, encodings.get(file)));
  }
  console.log(report.join('\n'));
  return failed ? 1 : 0;
}

// List the texts that are written in the code.
function hardcoded(pairs, values, read, encodings, own) {
  if (!['text', 'json'].includes(values.format)) throw new Error('"hardcoded" knows the formats text and json');
  if (values.code?.includes('none')) throw new Error('"hardcoded" needs the code');
  const missing = values.code?.find(path => !isFolder(path) && !isFile(path)), n = value => value.toLocaleString('en');
  if (missing !== undefined) throw new Error('Cannot find ' + missing);
  // A folder that is named is read, even if nothing in it is translated.
  const sources = readSources(new Set(pairs.map(pair => pair.source)), read);
  let { texts, left, files, catalog } = readHardcoded(values.code ?? ['.'], sources, { skip: [...pairs.flatMap(pair => [pair.source, pair.target]), ...own].filter(Boolean), every: !!values.code, ignored: ignoring(values.ignore) });
  if (!files) throw new Error('"hardcoded" found no code that it can read here');
  if (values.fix) texts = fixHardcoded(texts, catalog, pairs, read, encodings);
  if (values.format === 'json') console.log(JSON.stringify(texts.map(({ from: _, entries: __, filled: ___, ...text }) => text), null, 2));
  else {
    const count = new Set(texts.map(({ file }) => file)).size, known = texts.filter(({ keys }) => keys), fresh = texts.filter(({ keys }) => !keys);
    const show = ({ file, line, text, place, keys }) => console.log('  ' + clean(file + ':' + line) + '  ' + (place ? clean(place) + ' ' : '') + JSON.stringify(clean(text.length > 70 ? text.slice(0, 69) + '…' : text)) + (keys ? '  → ' + clean(keys.slice(0, 2).join(' or ')) + (keys.length > 2 ? ' or ' + (keys.length - 2) + ' more' : '') : ''));
    if (known.length) console.log('The language files have these already, under the key on the right:');
    known.forEach(show);
    if (fresh.length) console.log((known.length ? '\n' : '') + 'No language file has these:');
    fresh.forEach(show);
    console.log((texts.length ? '\n' : '') + 'DizeLint · ' + n(texts.length) + (texts.length === 1 ? ' text' : ' texts') + ' in ' + n(count) + (count === 1 ? ' file' : ' files') + (texts.length === 1 ? ' is' : ' are') + ' written in the code' + (known.length ? ', ' + n(known.length) + ' of them with a key already' : ''));
    for (const [folder, own] of left) console.log('Left out: ' + clean(folder || 'the main package') + ', which translates nothing (' + n(own) + (own === 1 ? ' text' : ' texts') + ').' + (folder ? ' To read it, add --code ' + clean(folder) : ' To read it, add --code .'));
    if (!values.fix && known.length) console.log('\n  --fix  uses the key in files that call their translations already');
    if (texts.length) console.log('\nA name can stay as it is. A comment with "dizelint-ignore" in the same line or the line before hides a text, and --ignore hides files.');
  }
  return values.strict && texts.length ? 1 : 0;
}

async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      syntax: { type: 'string' }, format: { type: 'string', default: 'text' },
      strict: { type: 'boolean' }, only: { type: 'string' }, baseline: { type: 'string' }, against: { type: 'string' }, locale: { type: 'string' },
      'source-language': { type: 'string' }, ignore: { type: 'string', multiple: true }, config: { type: 'string' }, prune: { type: 'boolean' }, outdated: { type: 'boolean' }, since: { type: 'string' }, judge: { type: 'string' }, code: { type: 'string', multiple: true }, keep: { type: 'string', multiple: true }, fix: { type: 'boolean' }, remove: { type: 'boolean' }, sure: { type: 'boolean' }, version: { type: 'boolean', short: 'v' }, help: { type: 'boolean', short: 'h' }
    }
  });
  if (values.help) { console.log(help); return 0; }
  if (values.version) { console.log(version()); return 0; }
  // A folder may have the name of a command.
  const command = ['init', 'accept', 'unused', 'hardcoded', 'rename', 'fill', 'export', 'import'].includes(positionals[0]) && !existsSync(positionals[0]) ? positionals.shift() : undefined;
  const plain = !command && !positionals.length && (process.argv.length === 2 || process.argv.slice(2).join() === '--fix');
  const encodings = new Map();
  const read = file => {
    const data = readFileSync(file);
    try {
      const { text, encoding } = decode(data, formatOf(file));
      encodings.set(file, encoding);
      return text;
    } catch { throw new Error('Invalid UTF-8 in ' + file); }
  };
  const configFile = values.config ?? (existsSync('dizelint.config.json') ? 'dizelint.config.json' : undefined);
  const config = configFile === undefined ? {} : parseConfig(read(configFile), configFile);
  if (command === 'init' && configFile !== undefined) throw new Error(configFile + ' is already here, nothing was changed. To accept the current findings, use "accept"');
  if (command === 'accept' && configFile === undefined) throw new Error('"accept" needs the settings that "init" writes');
  if (command && ((values.fix && command !== 'hardcoded') || values.prune)) throw new Error('Use --fix and --prune without "' + command + '"');
  if (values.sure && command !== 'unused') throw new Error('--sure belongs to "unused"');
  if (values.remove && command !== 'unused') throw new Error('--remove belongs to "unused". Use --prune for keys that the source does not have');
  // These take languages and Excel files, and find the folders by themselves.
  const subjects = [];
  if (command === 'export' || command === 'fill') for (const name of positionals.splice(0)) (isFolder(name) && !localeOf(name) ? positionals : subjects).push(name);
  if (command === 'import') subjects.push(...positionals.splice(0));
  if (command === 'rename') subjects.push(...positionals.splice(0, 2));
  if (values.against !== undefined && command) throw new Error('Use --against without "' + command + '"');
  const github = command === 'init' && usesGitHub();
  const choose = command === 'init' && values.only === undefined;
  let paths = (positionals.length ? positionals : config.folders ?? []).map(path => path.replace(/(?<=[^\\/])[\\/]+$/, '')), found;
  if (!paths.length) {
    if (values.prune) throw new Error('--prune removes texts, so name the folder of the translations');
    found = findFolders(values['source-language'] ?? config.sourceLanguage, [...config.ignore ?? [], ...values.ignore ?? []]);
    paths = found.folders;
  }
  const folders = paths.some(isFolder);
  // Options on the command line win over the file.
  if (folders) values['source-language'] ??= config.sourceLanguage;
  values.ignore = [...(config.ignore ?? []), ...(values.ignore ?? [])];
  values.only ??= config.only?.join(',');
  // A new text is not translated yet, so nobody could commit one if that counted.
  if (choose || (values.against !== undefined && values.only === undefined)) values.only = broken + (choose ? '' : (values.code ?? config.code ? ',undefined,unfilled' : '') + (values.outdated ?? config.outdated ? ',outdated' : ''));
  values.syntax ??= config.syntax ?? 'auto';
  values.strict ??= config.strict;
  values.baseline ??= config.baseline;
  if (!syntaxes.includes(values.syntax)) throw new Error('Unknown syntax ' + values.syntax);
  if (plain && found && configFile === undefined) values.format = 'overview';
  if (!['text', 'overview', 'json', 'github', 'gitlab', 'table', 'markdown'].includes(values.format)) throw new Error('Unknown format ' + values.format);
  const selected = values.only === undefined ? rules : values.only.split(',').map(code => code.trim());
  if (!selected.every(code => rules.includes(code))) throw new Error('Choose from ' + rules.join(', '));
  const history = values.outdated ?? config.outdated ?? (values.only !== undefined && selected.includes('outdated'));
  for (const name of ['since', 'judge']) if (values[name] !== undefined && !history) throw new Error('--' + name + ' needs --outdated');
  if (values.locale !== undefined && localeOf(values.locale) === undefined) throw new Error('Unknown locale ' + values.locale);
  if (values.against !== undefined && history) values.since ??= values.against;
  const single = !found && !command && paths.length === 1 && isFile(paths[0]) && !hasOriginals(paths[0]) ? findBeside(paths[0], values) : undefined;
  const pairs = found?.pairs ?? single?.pairs ?? findPairs(paths, values, read);
  const before = values.against === undefined ? undefined : openPast(values.against, { read, decode });
  const previous = values.baseline === undefined || command ? new Set() : baseline(read(values.baseline));
  const isKnown = (...finding) => previous.size > 0 && previous.has(identity(...finding));
  const reports = [], entries = [], problems = new Set(), seen = new Set();
  if (command === 'unused') return unused(pairs, values, config, read, encodings, [configFile, values.baseline]);
  if (command === 'rename') return rename(pairs, subjects, values, read, encodings, [configFile, values.baseline]);
  if (command === 'fill') return fill(pairs, subjects, values, read, encodings);
  if (command === 'export') return exportTexts(pairs, subjects, values, history, read);
  if (command === 'import') return importTexts(pairs, subjects, values, read, encodings);
  if (command === 'hardcoded') return hardcoded(pairs, values, read, encodings, [configFile, values.baseline]);
  // Without --code only --prune looks at the code, and "hardcoded" when --only names it.
  const inCode = values.only !== undefined && selected.includes('hardcoded');
  let folder = values.code ?? config.code ?? (inCode ? ['.'] : undefined);
  const none = folder?.length === 1 && folder[0] === 'none';
  const keep = keeping([...config.keep ?? [], ...values.keep ?? []]);
  let uses, fixed = 0, known = 0;
  const sources = new Set(pairs.map(pair => pair.source)), catalogs = pairs.flatMap(pair => [pair.source, pair.target]);
  if (choose && !folder) folder = codeFolders((await readCodeTogether(['.'], { skip: catalogs, keep })).usingFiles(readSources(sources, read)).filter(file => !ignoring([...values.ignore, ...found?.ignore ?? []])(file)));
  if (choose && folder && !none) selected.push('undefined', 'unfilled');
  if (!none && (folder || values.prune)) {
    const missing = folder?.find(path => !isFolder(path) && !isFile(path));
    if (missing !== undefined) throw new Error('Cannot find ' + missing);
    const texts = [];
    for (const source of sources) try { texts.push(read(source)); } catch { /* reported below */ }
    uses = await readCodeTogether(folder ?? ['.'], { skip: [...catalogs, values.baseline, configFile].filter(Boolean), catalogs: texts, keep });
    if (values.prune && uses.large.length) console.error('DizeLint — not read, over 1 MB: ' + clean(uses.large.slice(0, 5).join(', ')) + (uses.large.length > 5 ? ', …' : ''));
    if (!uses.size) throw new Error('No code found in ' + (folder ?? ['this folder']).join(', ') + '. Name its folder with --code, or use --code none');
  }
  let failed = false, base, loaded;
  const past = new Map();
  for (const { source, target, locale, sourceLocale, absent } of pairs) {
    // One unreadable file must not hide the findings in the others.
    try {
      if (loaded !== source) { base = read(source); loaded = source; }
      const options = { format: formatFor(source, target), syntax: values.syntax, sourceLocale: localeOf(sourceLocale ?? source),
        locale: localeOf(values.locale ?? locale ?? target) };
      const isOld = i => isKnown(source, target, i, locale) || !!before?.had({ source, target, locale }, i, options);
      const wanted = found => found.filter(i => selected.includes(i.code) && !(single?.original && i.side !== 'source') && !isOld(i));
      const text = absent ? emptyCatalog[options.format] : read(target);
      // --fix may have changed another language of the same file.
      if (source === target) base = text;
      let result = check(base, text, options), current = text;
      if (values.fix && !absent) {
        const { text: corrected, count } = fixAll(base, text, options, wanted);
        if (count) {
          if (source === target) base = corrected;
          current = corrected;
          result = check(base, corrected, options);
          writeFileSync(target, encode(corrected, encodings.get(target)));
          fixed += count;
          console.error('DizeLint — corrected ' + count + ' in ' + clean(target));
        }
      }
      if (values.prune && !absent) {
        const used = path => uses ? uses.use(path, target) : keep(path) && 'the settings';
        const { text: corrected, count, left, kept } = removeExtra(base, current, options, wanted, used);
        if (kept.length) console.error('DizeLint — kept ' + kept.length + ' in ' + clean(target) + ' that may be used: ' +
          clean(kept.slice(0, 5).map(([path, place]) => pointer(path) + ' (' + place + ')').join(', ')) + (kept.length > 5 ? ', …' : ''));
        if (count) {
          result = check(base, corrected, options);
          writeFileSync(target, encode(corrected, encodings.get(target)));
        }
        if (count + left) console.error('DizeLint — removed ' + count + ' unknown keys from ' + clean(target) + (left ? ', ' + left + ' need a change by hand' : ''));
      }
      known += result.issues.filter(i => selected.includes(i.code) && !(single?.original && i.side !== 'source') && isOld(i)).length;
      entries.push({ label: locale ?? localeOf(target) ?? target, result });
      // A key repeated in the source is one finding, not one per language.
      const issues = wanted(absent ? [absentFile] : result.issues).filter(i => !repeats(seen, source, i));
      if (issues.some(i => values.strict || i.severity === 'error')) failed = true;
      const report = { source, target, ...(source === target && { locale }), checked: result.checked, issues };
      reports.push(report);
      if (!absent) past.set(source, [...past.get(source) ?? [], { target, options, report, issues: result.issues, label: locale ?? localeOf(target) ?? target }]);
    } catch (e) {
      // An unreadable translation still counts as work to do.
      entries.push({ label: locale ?? localeOf(target) ?? target, checked: loaded === source ? countMessages(base, formatOf(source)) : 0 });
      problems.add(e instanceof CatalogError ? (e.side === 'source' ? source : target) + ':' + e.line + ' ' + e.detail : e.message);
    }
  }
  let old = [];
  if (history && selected.includes('outdated')) for (const [source, targets] of past) {
    const found = findOutdated(source, targets, { read, decode: (data, format) => decode(data, format).text, since: values.since });
    for (const { target, options, report, label } of targets)
      old.push(...(found.get(options) ?? []).filter(i => !isKnown(source, target, i, report.locale)).map(issue => ({ source, label, issue, report })));
  }
  if (values.judge !== undefined && old.length) {
    const same = judge(values.judge, old.map(({ issue }) => issue)), hidden = old.filter(({ issue }) => same(issue));
    for (const { source, sourceLine, pointer } of groupOutdated(hidden)) console.error('DizeLint — same meaning: ' + clean(source) + ':' + sourceLine + ' ' + clean(pointer));
    old = old.filter(entry => !hidden.includes(entry));
  }
  for (const { issue, report } of old) report.issues.push(issue);
  if (old.length && values.strict) failed = true;
  const origin = folder && uses ? readSources(sources, read) : [], ignored = ignoring(values.ignore);
  if (folder && uses) for (const { source, file, issues } of [...uses.codeIssues(origin, ignored), ...inCode ? hardcodedIssues(folder, origin, { skip: [...catalogs, values.baseline, configFile].filter(Boolean), ignored }) : []]) {
    const found = issues.filter(i => selected.includes(i.code) && !isKnown(source, file, i) && !before?.hadInCode(source, file, i));
    if (!found.length) continue;
    if (found.some(i => values.strict || i.severity === 'error')) failed = true;
    reports.push({ source, target: file, checked: 0, issues: found });
  }
  if (command) return finish();
  if (values.format === 'overview') {
    const all = reports.flatMap(({ source, target, locale, issues }) => issues.map(issue => ({ source, target, label: locale ?? localeOf(target) ?? target, locale, issue })));
    const texts = ({ source, target, locale, issue }) => {
      const trees = readPair(read(source), read(target), { format: formatOf(source), sourceLocale: localeOf(source), locale: localeOf(locale ?? target) });
      return [issue.sourcePath ?? issue.path, issue.path].map((path, i) => path.reduce((node, key) => node?.items?.get(key) ?? node?.items?.get(String(key)), trees[i])?.value).map(value => typeof value === 'string' ? value : undefined);
    };
    const languages = new Map();
    for (const [source, targets] of past) for (const { target, options, label, issues } of targets) languages.set(label, [...languages.get(label) ?? [], { source, target, options, issues }]);
    let ready = 0;
    for (const [label, files] of languages) ready += reusable(files.map(file => ({ ...file, sourceText: read(file.source), targetText: read(file.target) })), label).length;
    if (fixed) console.log('Corrected ' + (fixed === 1 ? '1 text' : fixed.toLocaleString('en') + ' texts') + '. Review the difference before you commit it.\n');
    console.log(overview({ entries, found: all, sources: [...sources], texts, ready, unread: problems.size }).split('\n').map(clean).join('\n'));
    // Missing texts are normal at a first look.
    failed = all.some(({ issue }) => issue.severity === 'error' && !['missing', 'blank'].includes(issue.code));
  }
  else if (values.format === 'json') console.log(JSON.stringify(reports, null, 2));
  else if (values.format === 'gitlab') console.log(JSON.stringify(toGitLab(reports, issue => clean(describe(issue)), values.strict), null, 2));
  else if (values.format === 'table') console.log(toTable(summarize(entries)));
  else if (values.format === 'markdown') console.log(toMarkdown(summarize(entries)));
  else for (const report of reports) {
    // One changed source text is one entry below, not one per language.
    const { source } = report, issues = report.issues.filter(i => i.code !== 'outdated');
    if ((folders || single?.original) && !issues.length) continue;
    console.log('DizeLint · ' + clean(issues.length && issues.every(i => i.side === 'source') ? source : report.target) + (report.locale ? ' (' + clean(report.locale) + ')' : '') + ' · ' + report.checked + ' checked · ' + issues.length + (issues.length === 1 ? ' finding' : ' findings'));
    for (const issue of issues) {
      // GitHub cannot annotate a file that does not exist.
      const file = issue.side === 'source' || (issue.absent && values.format === 'github') ? source : report.target;
      const line = issue.side === 'source' ? issue.sourceLine : issue.line;
      const description = issue.code + ' ' + (issue.pointer && issue.pointer + ' ') + '— ' + describe(issue);
      if (values.format === 'github') {
        const severity = values.strict ? 'error' : issue.severity;
        console.log('::' + severity + ' file=' + escapeFile(file) + ',line=' + line + ',title=DizeLint::' + escapeData(description));
      } else {
        console.log('  ' + clean(file) + ':' + line + '  ' + issue.severity + '  ' + clean(description));
      }
    }
  }
  if (old.length && ['text', 'github'].includes(values.format)) {
    const groups = groupOutdated(old);
    console.log('DizeLint · outdated · ' + groups.length + ' source texts changed after they were translated');
    for (const { source, sourceLine, pointer, before, after, since, languages } of groups) {
      const [was, now] = excerpts(before, after), list = languages.length + (languages.length === 1 ? ' language: ' : ' languages: ') + languages.join(', ');
      if (values.format === 'github') console.log('::' + (values.strict ? 'error' : 'warning') + ' file=' + escapeFile(source) + ',line=' + sourceLine + ',title=DizeLint::' + escapeData('outdated ' + pointer + ' — still translated as ' + JSON.stringify(was) + ' in ' + list));
      else console.log('  ' + clean(source) + ':' + sourceLine + '  ' + clean(pointer) + '  ' + (since ?? 'not committed') + '\n    was  ' + clean(was) + '\n    now  ' + clean(now) + '\n    ' + clean(list));
    }
  }
  if ((folders || single?.original) && ['text', 'github'].includes(values.format)) {
    const all = reports.flatMap(r => r.issues);
    const errors = all.filter(i => i.severity === 'error').length;
    const total = reports.reduce((sum, r) => sum + r.checked, 0);
    console.log('DizeLint · ' + entries.length + ' translations · ' + total + ' checked · ' +
      errors + ' errors · ' + (all.length - errors) + ' warnings' + (known ? ' · ' + known + ' known, not listed' : ''));
  }
  if (values.fix && !fixed) console.error('DizeLint — nothing to correct automatically');
  for (const problem of problems) console.error('DizeLint — ' + clean(problem));
  return problems.size ? 2 : failed ? 1 : 0;

  // Write the files of "init" and "accept". Existing files are only replaced by "accept".
  function finish() {
    const total = reports.reduce((sum, report) => sum + report.issues.length, 0), file = values.baseline ?? 'dizelint.baseline.json';
    if (command === 'accept') {
      writeFileSync(file, toBaseline(reports));
      console.log('DizeLint — ' + total + ' findings are in ' + clean(file) + ' now. Only new ones will be reported.' + (values.baseline ? '' : '\nAdd "baseline": "' + file + '" to ' + clean(configFile) + ' to use it.'));
    } else {
      if (total && existsSync(file)) throw new Error(file + ' is already here, nothing was changed');
      const ignore = [...values.ignore, ...found?.ignore ?? []], written = ['dizelint.config.json'];
      const settings = { folders: paths.map(path => path.replaceAll('\\', '/')), sourceLanguage: values['source-language'], ignore: ignore.length ? ignore : undefined,
        syntax: values.syntax === 'auto' ? undefined : values.syntax, code: none ? undefined : folder, only: selected, strict: values.strict, baseline: total ? file : undefined };
      writeFileSync('dizelint.config.json', JSON.stringify(settings, null, 2) + '\n');
      if (total) { writeFileSync(file, toBaseline(reports)); written.push(file); }
      const place = github && workflowPath();
      if (place && !existsSync(place)) {
        mkdirSync('.github/workflows', { recursive: true });
        writeFileSync(place, workflow);
        written.push(place);
      }
      console.log(setupReport({ folders: settings.folders, code: settings.code, known: total, written, github, place, job: usesGitLab() && gitlabJob(version()) }).split('\n').map(clean).join('\n'));
    }
    for (const problem of problems) console.error('DizeLint — ' + clean(problem));
    if (problems.size) console.error('DizeLint — correct these files, or add them to "ignore" in the settings. The check fails until then');
    return problems.size ? 2 : 0;
  }
}

try { process.exitCode = await run(); }
catch (error) {
  console.error('DizeLint — ' + (error.message === help ? help : clean(error.message)));
  process.exitCode = 2;
}
