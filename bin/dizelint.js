#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { check, CatalogError, formatOf, localeOf, rules, syntaxes } from '../lib/check.js';
import { absentFile, discover } from '../lib/discover.js';
import { ignoring, parseConfig } from '../lib/config.js';

const help = [
  'dizelint [options] SOURCE TARGET [TARGET2 ...]    JSON, PHP or YAML files',
  'dizelint [options] FOLDER [FOLDER2 ...]',
  '  --source-language TAG        Language to compare with in folders (default en)',
  '  --ignore PATTERN             Skip paths in folders, repeatable (* and ** allowed)',
  '  --config FILE                Settings (default dizelint.config.json, if present)',
  '  --syntax auto|simple|icu|laravel  Select message syntax (default auto)',
  '  --locale TAG                 Target language for plural keys (default from file name)',
  '  --only RULE[,RULE...]        Filter by ' + rules.join(', '),
  '  --baseline REPORT.json       Ignore findings in a previous JSON report',
  '  --format text|json|github    Output format (default text)',
  '  --strict                     Fail on warnings too',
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
function describe(issue) {
  if (issue.absent) return 'translation file does not exist';
  if (['placeholder', 'tag'].includes(issue.code)) {
    const parts = [];
    if (issue.missing.length) parts.push('expected ' + issue.missing.join(', '));
    if (issue.unexpected.length) parts.push('unexpected ' + issue.unexpected.join(', '));
    return parts.join(' / ');
  }
  if (issue.code === 'plural') return 'this language also needs the "' + issue.category + '" form';
  if (issue.code === 'type') return 'expected ' + issue.sourceType + ', found ' + issue.targetType;
  if (issue.code === 'icu') return issue.side + ' — ' + issue.detail;
  return { blank: 'empty translation', untranslated: 'same text as the source', missing: 'key absent from target', extra: 'key absent from source' }[issue.code];
}

// Line numbers move when an unrelated key is added. Keep the actual token
// delta in the identity so a changed mismatch still reaches the reviewer.
function identity(source, target, issue) {
  return JSON.stringify([source, target, issue.pointer, issue.code, issue.side,
    issue.detail, issue.sourceType, issue.targetType, issue.syntax,
    issue.missing?.slice().sort(), issue.unexpected?.slice().sort()]);
}

function baseline(text) {
  const reports = JSON.parse(text);
  if (!Array.isArray(reports)) throw new Error('Expected an array of DizeLint reports');
  const seen = new Set();
  for (const { source, target, issues } of reports) {
    if (typeof source !== 'string' || typeof target !== 'string' || !Array.isArray(issues))
      throw new Error('Invalid baseline report');
    for (const issue of issues) {
      if (!rules.includes(issue.code) || typeof issue.pointer !== 'string') throw new Error('Invalid baseline finding');
      seen.add(identity(source, target, issue));
    }
  }
  return seen;
}

const EMPTY = { json: '{}', php: '<?php return [];', yaml: '' };
function formatFor(source, target) {
  const format = formatOf(source);
  if (format !== formatOf(target)) throw new Error('Cannot compare ' + source + ' with ' + target + ', the formats differ');
  return format;
}

function isFolder(path) {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

function findPairs(paths, values) {
  const folders = paths.filter(isFolder);
  if (!folders.length) {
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
  return [...new Map(pairs.map(pair => [pair.source + '\0' + pair.target, pair])).values()];
}

function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      syntax: { type: 'string' }, format: { type: 'string', default: 'text' },
      strict: { type: 'boolean' }, only: { type: 'string' }, baseline: { type: 'string' }, locale: { type: 'string' },
      'source-language': { type: 'string' }, ignore: { type: 'string', multiple: true }, config: { type: 'string' }, help: { type: 'boolean', short: 'h' }
    }
  });
  if (values.help) { console.log(help); return 0; }
  const read = file => {
    const data = readFileSync(file);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(data); }
    catch { throw new Error('Invalid UTF-8 in ' + file); }
  };
  const configFile = values.config ?? (existsSync('dizelint.config.json') ? 'dizelint.config.json' : undefined);
  const config = configFile === undefined ? {} : parseConfig(read(configFile), configFile);
  const paths = positionals.length ? positionals : config.folders ?? [];
  if (!paths.length) throw new Error(help);
  const folders = paths.some(isFolder);
  // Options on the command line win over the file.
  if (folders) values['source-language'] ??= config.sourceLanguage;
  values.ignore = [...(config.ignore ?? []), ...(values.ignore ?? [])];
  values.only ??= config.only?.join(',');
  values.syntax ??= config.syntax ?? 'auto';
  values.strict ??= config.strict;
  values.baseline ??= config.baseline;
  if (!syntaxes.includes(values.syntax)) throw new Error('Unknown syntax ' + values.syntax);
  if (!['text', 'json', 'github'].includes(values.format)) throw new Error('Unknown format ' + values.format);
  const selected = values.only === undefined ? rules : values.only.split(',').map(code => code.trim());
  if (!selected.every(code => rules.includes(code))) throw new Error('Choose from ' + rules.join(', '));
  if (values.locale !== undefined && localeOf(values.locale) === undefined) throw new Error('Unknown locale ' + values.locale);
  const pairs = findPairs(paths, values);
  const previous = values.baseline === undefined ? new Set() : baseline(read(values.baseline));
  const reports = [], problems = new Set();
  let failed = false, base, loaded;
  for (const { source, target, locale, absent } of pairs) {
    // One unreadable file must not hide the findings in the others.
    try {
      if (loaded !== source) { base = read(source); loaded = source; }
      const options = { format: formatFor(source, target), syntax: values.syntax, sourceLocale: localeOf(source),
        locale: localeOf(values.locale ?? locale ?? target) };
      const result = check(base, absent ? EMPTY[options.format] : read(target), options);
      const found = absent ? [absentFile] : result.issues;
      const issues = found.filter(i => selected.includes(i.code) && !previous.has(identity(source, target, i)));
      if (issues.some(i => values.strict || i.severity === 'error')) failed = true;
      reports.push({ source, target, checked: result.checked, issues });
    } catch (e) {
      problems.add(e instanceof CatalogError ? (e.side === 'source' ? source : target) + ':' + e.line + ' ' + e.detail : e.message);
    }
  }
  if (values.format === 'json') console.log(JSON.stringify(reports, null, 2));
  else for (const report of reports) {
    const { source } = report;
    if (folders && !report.issues.length) continue;
    console.log('DizeLint · ' + clean(report.target) + ' · ' + report.checked + ' checked · ' + report.issues.length + ' findings');
    for (const issue of report.issues) {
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
  if (folders && values.format !== 'json') {
    const all = reports.flatMap(r => r.issues);
    const errors = all.filter(i => i.severity === 'error').length;
    const total = reports.reduce((sum, r) => sum + r.checked, 0);
    console.log('DizeLint · ' + reports.length + ' translations · ' + total + ' checked · ' +
      errors + ' errors · ' + (all.length - errors) + ' warnings');
  }
  for (const problem of problems) console.error('DizeLint — ' + clean(problem));
  return problems.size ? 2 : failed ? 1 : 0;
}

try { process.exitCode = run(); }
catch (error) {
  console.error('DizeLint — ' + (error.message === help ? help : clean(error.message)));
  process.exitCode = 2;
}
