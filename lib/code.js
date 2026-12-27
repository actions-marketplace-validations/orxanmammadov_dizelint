import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { posix, resolve, sep } from 'node:path';
import { pointer } from './check.js';
import { indexHardcoded } from './hardcoded.js';
import { indexCode, isCode, isSkipped, isTest } from './usage.js';

// Calls add(path, text, listed) for each file with code. Returns the files that are too large to read.
function readFiles(paths, { skip = [], root = '.' }, add) {
  const large = [], hidden = new Set([...skip].map(path => resolve(root, path)));
  function walk(inside) {
    for (const entry of readdirSync(resolve(root, inside), { withFileTypes: true })) {
      const path = posix.join(inside, entry.name), full = resolve(root, path);
      if (hidden.has(full)) continue;
      if (entry.isDirectory()) {
        if (isSkipped(entry.name) || (entry.name === 'vendor' && existsSync(resolve(full, 'autoload.php')))) continue;
        walk(path);
      } else if (entry.isFile() && isCode(path)) {
        if (isCode(path, statSync(full).size)) add(path, readFileSync(full, 'utf8'));
        else large.push(path);
      }
    }
  }
  for (const path of new Set(paths.map(path => posix.normalize(path.split(sep).join('/')).replace(/(?<=.)\/$/, '')))) {
    if (statSync(resolve(root, path)).isDirectory()) walk(path);
    else add(path, readFileSync(resolve(root, path), 'utf8'), true);
  }
  return large;
}

/**
 * Index the code of a project. Paths are folders, or files with keys such as an export of a database.
 * "skip" holds the paths of the catalogs. The result also has "large", the files that are too large to read.
 */
export function readCode(paths, { skip, root, catalogs = [], keep } = {}) {
  const index = indexCode(keep), large = readFiles(paths, { skip, root }, index.add);
  return { ...index.finish(catalogs), large };
}

/** The texts that are written in the code itself. "sources" come from readSources(). */
export function readHardcoded(paths, sources, { skip, root, every, ignored } = {}) {
  const catalog = [];
  for (const [, node] of sources) (function walk(node, path) {
    if (node.items?.size) for (const [key, child] of node.items) walk(child, [...path, key]);
    else if (node.type === 'string') catalog.push([path.join('.'), node.value]);
  })(node, []);
  const index = indexHardcoded(catalog);
  readFiles(paths, { skip, root }, (path, text) => { if (!isTest(path)) index.add(path, text); });
  return index.finish({ every, ignored });
}

/** The same as findings of the rule "hardcoded", by file. */
export function hardcodedIssues(paths, sources, options) {
  const reports = new Map(), source = sources[0]?.[0];
  if (source === undefined) return [];
  for (const { file, line, text, keys } of readHardcoded(paths, sources, options).texts) {
    if (!reports.has(file)) reports.set(file, { source, file, issues: [] });
    reports.get(file).issues.push({ code: 'hardcoded', severity: 'warning', path: [text], pointer: pointer([text]), line, sourceLine: null, ...(keys && { keys }) });
  }
  return [...reports.values()];
}
