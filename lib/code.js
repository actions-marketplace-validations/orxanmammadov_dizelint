import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { posix, resolve, sep } from 'node:path';
import { indexCode, isCode, isSkipped } from './usage.js';

/**
 * Index the code of a project. Paths are folders, or files with keys such as an export of a database.
 * "skip" holds the paths of the catalogs. The result also has "large", the files that are too large to read.
 */
export function readCode(paths, { skip = [], root = '.', catalogs = [], keep } = {}) {
  const index = indexCode(keep), large = [], hidden = new Set([...skip].map(path => resolve(root, path)));
  function walk(inside) {
    for (const entry of readdirSync(resolve(root, inside), { withFileTypes: true })) {
      const path = posix.join(inside, entry.name), full = resolve(root, path);
      if (hidden.has(full)) continue;
      if (entry.isDirectory()) {
        if (isSkipped(entry.name) || (entry.name === 'vendor' && existsSync(resolve(full, 'autoload.php')))) continue;
        walk(path);
      } else if (entry.isFile() && isCode(path)) {
        if (isCode(path, statSync(full).size)) index.add(path, readFileSync(full, 'utf8'));
        else large.push(path);
      }
    }
  }
  for (const path of new Set(paths.map(path => posix.normalize(path.split(sep).join('/')).replace(/(?<=.)\/$/, '')))) {
    if (statSync(resolve(root, path)).isDirectory()) walk(path);
    else index.add(path, readFileSync(resolve(root, path), 'utf8'), true);
  }
  return { ...index.finish(catalogs), large };
}
