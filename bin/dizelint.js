#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { check, CatalogError, localeOf, rules, syntaxes } from '../lib/check.js';

const help = [
  'dizelint [options] SOURCE.json TARGET.json [TARGET2.json ...]',
  '  --syntax auto|simple|icu     Select message syntax (default auto)',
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
  if (['placeholder', 'tag'].includes(issue.code)) {
    const parts = [];
    if (issue.missing.length) parts.push('expected ' + issue.missing.join(', '));
    if (issue.unexpected.length) parts.push('unexpected ' + issue.unexpected.join(', '));
    return parts.join(' / ');
  }
  if (issue.code === 'plural') return 'this language also needs the "' + issue.category + '" form';
  if (issue.code === 'type') return 'expected ' + issue.sourceType + ', found ' + issue.targetType;
  if (issue.code === 'icu') return issue.side + ' — ' + issue.detail;
  return { blank: 'empty translation', missing: 'key absent from target', extra: 'key absent from source' }[issue.code];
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

function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      syntax: { type: 'string', default: 'auto' }, format: { type: 'string', default: 'text' },
      strict: { type: 'boolean' }, only: { type: 'string' }, baseline: { type: 'string' }, locale: { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    }
  });
  if (values.help) { console.log(help); return 0; }
  if (positionals.length < 2) throw new Error(help);
  if (!syntaxes.includes(values.syntax)) throw new Error('Unknown syntax ' + values.syntax);
  if (!['text', 'json', 'github'].includes(values.format)) throw new Error('Unknown format ' + values.format);
  const selected = values.only === undefined ? rules : values.only.split(',').map(code => code.trim());
  if (!selected.every(code => rules.includes(code))) throw new Error('Choose from ' + rules.join(', '));
  if (values.locale !== undefined && localeOf(values.locale) === undefined) throw new Error('Unknown locale ' + values.locale);
  const [source, ...targets] = positionals;
  const read = file => {
    const data = readFileSync(file);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(data); }
    catch { throw new Error('Invalid UTF-8 in ' + file); }
  };
  const base = read(source);
  const previous = values.baseline === undefined ? new Set() : baseline(read(values.baseline));
  let failed = false;
  const reports = targets.map(target => {
    let result;
    try { result = check(base, read(target), { syntax: values.syntax, locale: values.locale ? localeOf(values.locale) : localeOf(target) }); }
    catch (e) {
      if (e instanceof CatalogError) throw new Error((e.side === 'source' ? source : target) + ':' + e.line + ' ' + e.detail);
      throw e;
    }
    const issues = result.issues.filter(i => selected.includes(i.code) && !previous.has(identity(source, target, i)));
    if (issues.some(i => values.strict || i.severity === 'error')) failed = true;
    return { source, target, checked: result.checked, issues };
  });
  if (values.format === 'json') console.log(JSON.stringify(reports, null, 2));
  else for (const report of reports) {
    console.log('DizeLint · ' + clean(report.target) + ' · ' + report.checked + ' checked · ' + report.issues.length + ' findings');
    for (const issue of report.issues) {
      const file = issue.side === 'source' ? source : report.target;
      const line = issue.side === 'source' ? issue.sourceLine : issue.line;
      const description = issue.code + ' ' + issue.pointer + ' — ' + describe(issue);
      if (values.format === 'github') {
        const severity = values.strict ? 'error' : issue.severity;
        console.log('::' + severity + ' file=' + escapeFile(file) + ',line=' + line + ',title=DizeLint::' + escapeData(description));
      } else {
        console.log('  ' + clean(file) + ':' + line + '  ' + issue.severity + '  ' + clean(description));
      }
    }
  }
  return failed ? 1 : 0;
}

try { process.exitCode = run(); }
catch (error) {
  console.error('DizeLint — ' + (error.message === help ? help : clean(error.message)));
  process.exitCode = 2;
}
