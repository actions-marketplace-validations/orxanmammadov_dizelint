import { appendFileSync, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { parse, TYPE } from '@formatjs/icu-messageformat-parser';
import { CatalogError, check, countMessages, emptyCatalog, formatOf, localeOf, pointer, repeats } from './lib/check.js';
import { absentFile, discover } from './lib/discover.js';
import { summarize, toMarkdown } from './lib/summary.js';
import { ignoring, parseConfig } from './lib/config.js';
import { baseline, identity } from './lib/baseline.js';
import { hasOriginals } from './lib/pairs.js';
import { ownPairs } from './lib/originals.js';
import { decode } from './lib/encoding.js';
import { hardcodedIssues, readCode } from './lib/code.js';
import { describeUse } from './lib/given.js';
import { keeping, readSources } from './lib/usage.js';
import { excerpts, findOutdated, groupOutdated } from './lib/history.js';

// Compare literal slots inside like-for-like ICU cases. Restrict matches to
// phrases or the words immediately surrounding #. Names and units can match
// legitimately, so copied wording is always a review hint, never a failure.
function literals(text) {
  const slots = new Map();
  function walk(nodes, route) {
    const occurrences = new Map();
    for (const [index, node] of nodes.entries()) {
      if (node.options) {
        const key = JSON.stringify([node.value, node.type, node.pluralType]);
        const occurrence = occurrences.get(key) ?? 0;
        occurrences.set(key, occurrence + 1);
        for (const [label, option] of Object.entries(node.options)) {
          walk(option.value, [...route, [key, occurrence, label]]);
        }
      }
      if (!route.length || node.type !== TYPE.literal) continue;
      const words = node.value.trim().normalize('NFC').replace(/\s+/gu, ' ');
      const letters = words.match(/\p{L}+/gu) ?? [];
      const nearCount = nodes[index - 1]?.type === TYPE.pound || nodes[index + 1]?.type === TYPE.pound;
      if (!letters.length || letters.join('').length < 3 || (letters.length < 2 && !nearCount)) continue;
      slots.set(JSON.stringify([route, index]), { words, label: route.map(part => part[2]).join(' / ') });
    }
  }
  walk(parse(text, { ignoreTag: true, requiresOtherClause: true }), []);
  return slots;
}

export function copiedCases(source, target) {
  const matches = new Set();
  const original = literals(source);
  for (const [id, { words, label }] of literals(target)) {
    if (original.get(id)?.words === words) matches.add(label);
  }
  return [...matches];
}

export function review(source, target, { syntax = 'auto', coverage = false, copied = true, locale, sourceLocale, format = 'json', onResult } = {}) {
  const result = check(source, target, { syntax, locale, sourceLocale, format });
  onResult?.(result);
  const problems = new Set(result.issues.filter(issue => !['tag', 'number', 'opposite', 'foreign', 'link'].includes(issue.code)).map(issue => issue.pointer));
  const issues = result.issues.filter(i => coverage || !['missing', 'extra', 'plural', 'untranslated'].includes(i.code));
  if (!copied || !['json', 'arb'].includes(format) || syntax === 'simple') return issues;

  function visit(a, b, path) {
    const location = pointer(path);
    if (problems.has(location)) return;
    if (typeof a === 'string' && typeof b === 'string') {
      if (!/\{\s*[^,{}\s]+\s*,\s*(?:plural|select|selectordinal)\s*,/u.test(a)) return;
      const labels = copiedCases(a, b);
      if (labels.length) issues.push({ code: 'copied', severity: 'warning', pointer: location, labels });
    } else if (a && b && typeof a === 'object' && typeof b === 'object') {
      for (const key of Object.keys(a)) {
        if (Object.hasOwn(b, key)) visit(a[key], b[key], [...path, key]);
      }
    }
  }
  const json = raw => Object.fromEntries(Object.entries(JSON.parse(raw.replace(/^\uFEFF/, '')))
    .filter(([key]) => format !== 'arb' || !key.startsWith('@')));
  visit(json(source), json(target), []);
  return issues;
}

function inWorkspace(root, path) {
  const file = realpathSync(resolve(root, path));
  const local = relative(realpathSync(root), file);
  if (isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) throw new Error('Path must be inside the workspace');
  return file;
}

export function readCatalog(root, path) {
  if (isAbsolute(path) || !/\.(?:json|arb|php|xcstrings|po|xliff?|xlf|properties|resx|strings(?:dict)?|xml|ya?ml|[cm]?[jt]s)$/i.test(path)) throw new Error('Expected a relative .json, .arb, .js, .ts, .php, .strings, .stringsdict, .xcstrings, .po, .xliff, .properties, .resx, .xml or .yml path');
  const file = inWorkspace(root, path);
  if (!statSync(file).isFile()) throw new Error('Catalog must be a file inside the workspace');
  return decode(readFileSync(file), formatOf(file)).text.replace(/^\uFEFF/, '');
}

function folderPairs(root, folder, language, ignored) {
  if (isAbsolute(folder)) throw new Error('Expected a relative folder');
  if (!statSync(inWorkspace(root, folder)).isDirectory()) throw new Error('Expected a folder, or a source and its translations');
  const prefix = relative(root, resolve(root, folder)).split(sep).join('/');
  return discover(inWorkspace(root, folder), language, { shown: prefix, ignored });
}

function escape(value) {
  return String(value).replaceAll('%','%25').replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/gu,' ');
}
function flag(value, fallback) {
  if (value === undefined) return fallback;
  if (!['true','false'].includes(value)) throw new Error('Expected true or false');
  return value === 'true';
}

// GitHub supplies INPUT_* variables. The same bundle can run from a shell
// with positional file paths, for reproducing results without a runner.
export function run(args, env) {
  const action = !args.length;
  const inputs = action ? [env.INPUT_SOURCE, ...(env.INPUT_TARGETS ?? '').split(/\r?\n/)] : args;
  const [source, ...rest] = inputs.map(path => path?.trim());
  const targets = [...new Set(rest.filter(Boolean))];
  const root = action ? (env.GITHUB_WORKSPACE || process.cwd()) : process.cwd();
  // The same settings as on the command line. Inputs of the workflow win over the file.
  const settings = 'dizelint.config.json';
  const config = existsSync(resolve(root, settings)) ? parseConfig(readCatalog(root, settings), settings) : {};
  const input = name => (action && env['INPUT_' + name]?.trim()) || undefined;
  const accepted = config.baseline === undefined ? new Set() : baseline(readCatalog(root, config.baseline));
  const options = action ? {
    syntax: input('SYNTAX') || config.syntax || 'auto', copied: flag(env.INPUT_COPIED, true), coverage: flag(env.INPUT_COVERAGE, false)
  } : { syntax: config.syntax ?? 'auto' };
  let pairs = [];
  const single = !targets.length && source, catalog = single && hasOriginals(source);
  const folder = action ? input('DIRECTORY') : single;
  const folders = folder ? [folder] : source || targets.length ? [] : config.folders ?? [];
  if (action && folder && (source || targets.length)) throw new Error('Set either directory or source and targets');
  if (catalog) {
    const { pairs: own, skipped } = ownPairs([[source, readCatalog(root, source)]], input('SOURCE-LANGUAGE') ?? config.sourceLanguage);
    if (skipped.length) throw new Error(source + ' — ' + skipped[0][1]);
    pairs = own;
  }
  else if (folders.length) {
    const patterns = [...config.ignore ?? [], ...(input('IGNORE') ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)];
    for (const path of folders) {
      const found = folderPairs(root, path, input('SOURCE-LANGUAGE') ?? config.sourceLanguage, ignoring(patterns));
      for (const { file, reason } of found.skipped) console.log('DizeLint · skipped ' + escape(file) + ', ' + reason);
      pairs.push(...found.pairs);
    }
  } else {
    if (!source || !targets.length) throw new Error('Usage: node review.cjs folder, or node review.cjs source.json target.json [more.json ...]');
    pairs = targets.map(target => ({ source, target }));
  }
  const problems = new Set();
  const entries = [], seen = new Set(), past = new Map();
  const history = action ? flag(input('OUTDATED'), config.outdated ?? false) : config.outdated;
  let errors = 0;
  for (const { source, target, locale, sourceLocale, absent } of pairs) {
    let findings, result;
    const label = locale ?? localeOf(target) ?? target;
    try {
      const format = formatOf(source);
      if (format !== formatOf(target)) throw new Error('Source and translation formats differ');
      findings = absent ? (options.coverage ? [absentFile] : [])
        : review(readCatalog(root, source), readCatalog(root, target), { ...options, format, onResult: r => { result = r; }, sourceLocale: localeOf(sourceLocale ?? source), locale: localeOf(locale ?? target) });
      if (absent) result = check(readCatalog(root, source), emptyCatalog[format], { format });
      entries.push({ label, result });
      if (history && !absent) past.set(source, [...past.get(source) ?? [], { target, label, locale, options: { format, sourceLocale: localeOf(sourceLocale ?? source), locale: localeOf(locale ?? target) } }]);
    } catch (error) {
      let checked = 0;
      try { checked = countMessages(readCatalog(root, source), formatOf(source)); } catch { /* reported below */ }
      entries.push({ label, checked });
      problems.add(error instanceof CatalogError
        ? (error.side === 'source' ? source : target) + ':' + error.line + ' ' + error.detail : target + ' — ' + error.message);
      continue;
    }
    findings = findings.filter(issue => (issue.code === 'copied' || !config.only || config.only.includes(issue.code)) &&
      !accepted.has(identity(source, target, issue, locale)) && !repeats(seen, source, issue));
    if (absent && !findings.length) continue;
    console.log('DizeLint · ' + escape(target) + (source === target ? ' (' + escape(locale) + ')' : '') + ' · ' + findings.length + ' findings');
    for (const issue of findings) {
      // GitHub cannot annotate a file that does not exist.
      const file = issue.side === 'source' || issue.absent ? source : target;
      const line = issue.side === 'source' ? issue.sourceLine : issue.line;
      const why = issue.absent ? 'translation file does not exist' : issue.code === 'copied' ? 'Check for source wording in ICU ' + issue.labels.join(', ') : ['tag', 'placeholder'].includes(issue.code)
        ? issue.code + ': expected ' + (issue.missing.join(', ') || 'none') + ', unexpected ' + (issue.unexpected.join(', ') || 'none') : issue.code === 'foreign' ? issue.unexpected.map(word => JSON.stringify(word)).join(', ') + (issue.unexpected.length === 1 ? ' is' : ' are') + ' in the letters of another language' : issue.code === 'link' ? issue.unexpected.join(', ') + ' is not a link any more, because of a space or another sign in it' : issue.code === 'opposite' ? JSON.stringify(issue.own) + ' and ' + JSON.stringify(issue.opposite) + ' have the same translation' : issue.code === 'number' ? 'the original says ' + issue.missing.join(', ') + ', the translation ' + issue.unexpected.join(', ') : issue.code === 'duplicate' ? 'key appears twice, the text on line ' + issue.firstLine + ' is lost' : issue.code;
      const message = escape((issue.pointer && issue.pointer + ' — ') + why);
      // Copied wording is a hint, so it never fails the check.
      const severity = config.strict && issue.code !== 'copied' ? 'error' : issue.severity;
      if (severity === 'error') errors++;
      if (action) {
        const filename = escape(file).replaceAll(':','%3A').replaceAll(',','%2C');
        const at = line ? ',line=' + line : '';
        console.log('::' + severity + ' file=' + filename + at + ',title=DizeLint::' + message);
      } else console.log('  ' + severity + ' ' + message);
    }
  }
  // Source texts that changed after they were translated. A pull request answers only for its own changes.
  const old = [], base = action && env.GITHUB_BASE_REF;
  if (!config.only || config.only.includes('outdated')) for (const [source, targets] of past) {
    const found = findOutdated(source, targets, { root, read: path => readCatalog(root, path), decode: (data, format) => decode(data, format).text.replace(/^\uFEFF/, ''), since: base ? 'refs/remotes/origin/' + base : undefined });
    for (const { target, label, locale, options } of targets)
      old.push(...(found.get(options) ?? []).filter(issue => !accepted.has(identity(source, target, issue, locale))).map(issue => ({ source, label, issue })));
  }
  for (const { source, sourceLine, pointer, before, languages } of groupOutdated(old)) {
    const severity = config.strict ? 'error' : 'warning', message = escape(pointer + ' — still translated as ' + JSON.stringify(excerpts(before, before)[0]) + ' in ' + languages.join(', '));
    if (severity === 'error') errors++;
    console.log(action ? '::' + severity + ' file=' + escape(source).replaceAll(':', '%3A').replaceAll(',', '%2C') + ',line=' + sourceLine + ',title=DizeLint::' + message : '  ' + severity + ' ' + escape(source) + ':' + sourceLine + ' ' + message);
  }
  // Keys and variables that the code asks for, with "code" in the settings. Texts in the code only when "only" names them.
  const hardcoded = config.only?.includes('hardcoded') && config.code?.[0] !== 'none', code = config.code ?? (hardcoded ? ['.'] : undefined);
  if (code && code[0] !== 'none' && (!config.only || config.only.some(rule => ['undefined', 'unfilled', 'hardcoded'].includes(rule)))) {
    for (const path of code) if (isAbsolute(path) || !inWorkspace(root, path)) throw new Error('Expected a relative path in "code"');
    const paths = new Set(pairs.map(pair => pair.source)), get = path => readCatalog(root, path), texts = [];
    for (const path of paths) try { texts.push(get(path)); } catch { /* reported above */ }
    const skip = pairs.flatMap(pair => [pair.source, pair.target]), sources = readSources(paths, get), ignored = ignoring(config.ignore);
    const uses = readCode(code, { root, keep: keeping(config.keep), catalogs: texts, skip });
    for (const { source, file, issues } of [...uses.codeIssues(sources, ignored), ...hardcoded ? hardcodedIssues(code, sources, { root, skip, ignored }) : []]) {
      for (const issue of issues.filter(item => (!config.only || config.only.includes(item.code)) && !accepted.has(identity(source, file, item)))) {
        const severity = config.strict ? 'error' : issue.severity, message = escape(issue.path[0] + ' — ' + describeUse(issue));
        if (severity === 'error') errors++;
        console.log(action ? '::' + severity + ' file=' + escape(file).replaceAll(':', '%3A').replaceAll(',', '%2C') + ',line=' + issue.line + ',title=DizeLint::' + message : '  ' + severity + ' ' + escape(file) + ':' + issue.line + ' ' + message);
      }
    }
  }
  // GitHub shows this table on the page of the workflow run.
  if (action && env.GITHUB_STEP_SUMMARY && flag(env.INPUT_SUMMARY, true)) {
    try { appendFileSync(env.GITHUB_STEP_SUMMARY, '### DizeLint\n\n' + toMarkdown(summarize(entries)) + '\n\n'); }
    catch (error) { console.log('DizeLint · summary not written, ' + escape(error.message)); }
  }
  for (const problem of problems) console.error('DizeLint — ' + escape(problem));
  return problems.size ? 2 : errors ? 1 : 0;
}

export function main() {
  try { process.exitCode = run(process.argv.slice(2), process.env); }
  catch (error) {
    console.error('DizeLint — ' + escape(error.message));
    process.exitCode = 2;
  }
}
