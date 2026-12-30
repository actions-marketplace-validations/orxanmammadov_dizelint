import { existsSync, readdirSync, readFile, readFileSync, statSync } from 'node:fs';
import { posix, resolve, sep } from 'node:path';
import { pointer } from './check.js';
import { catalogOf, indexHardcoded } from './hardcoded.js';
import { indexCode, isCode, isSkipped } from './usage.js';

// The files with code, as [path, full path, listed], and the ones that are too large to read.
function listFiles(paths, { skip = [], root = '.' }) {
  const files = [], large = [], hidden = new Set([...skip].map(path => resolve(root, path)));
  function walk(inside) {
    for (const entry of readdirSync(resolve(root, inside), { withFileTypes: true })) {
      const path = posix.join(inside, entry.name), full = resolve(root, path);
      if (hidden.has(full)) continue;
      if (entry.isDirectory()) {
        if (isSkipped(entry.name) || (entry.name === 'vendor' && existsSync(resolve(full, 'autoload.php')))) continue;
        walk(path);
      } else if (entry.isFile() && isCode(path)) {
        if (isCode(path, statSync(full).size)) files.push([path, full]);
        else large.push(path);
      }
    }
  }
  for (const path of new Set(paths.map(path => posix.normalize(path.split(sep).join('/')).replace(/(?<=.)\/$/, '')))) {
    if (statSync(resolve(root, path)).isDirectory()) walk(path);
    else files.push([path, resolve(root, path), true]);
  }
  return { files, large };
}

// Calls add(path, text, listed) for each file with code. Returns the files that are too large to read.
export function readFiles(paths, options, add) {
  const { files, large } = listFiles(paths, options);
  for (const [path, full, listed] of files) add(path, readFileSync(full, 'utf8'), listed);
  return large;
}

/** The same as readFiles(), in the same order. It reads several files at once, which takes less time in a large project. */
export async function readFilesTogether(paths, options, add) {
  const { files, large } = listFiles(paths, options), size = 400;
  for (let from = 0; from < files.length; from += size) {
    const part = files.slice(from, from + size), texts = [];
    let next = 0;
    await Promise.all(Array.from({ length: 32 }, () => new Promise((done, fail) => {
      const read = () => {
        const i = next++;
        if (i >= part.length) done();
        else readFile(part[i][1], 'utf8', (error, text) => { if (error) fail(error); else { texts[i] = text; read(); } });
      };
      read();
    })));
    for (const [i, [path,, listed]] of part.entries()) add(path, texts[i], listed);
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

/** The same as readCode(), with several files at once. */
export async function readCodeTogether(paths, { skip, root, catalogs = [], keep } = {}) {
  const index = indexCode(keep), large = await readFilesTogether(paths, { skip, root }, index.add);
  return { ...index.finish(catalogs), large };
}

/** The texts that are written in the code itself. "sources" come from readSources(). */
export function readHardcoded(paths, sources, { skip, root, every, ignored } = {}) {
  const catalog = catalogOf(sources), index = indexHardcoded(catalog);
  readFiles(paths, { skip, root }, (path, text) => index.add(path, text));
  return { ...index.finish({ every, ignored }), catalog };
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
