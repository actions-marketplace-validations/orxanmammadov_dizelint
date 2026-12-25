import { parseTree, printParseErrorCode } from 'jsonc-parser';
import { compareMessages } from './tokens.js';

export const rules = ['missing', 'extra', 'blank', 'type', 'placeholder', 'icu'];
export const syntaxes = ['auto', 'simple', 'icu'];

export class CatalogError extends Error {
  constructor(side, line, detail) {
    super(side + ' L' + line + ' — ' + detail);
    this.side = side;
    this.line = line;
    this.detail = detail;
  }
}

export function pointer(path) {
  return path.map(part => '/' + String(part).replaceAll('~', '~0').replaceAll('/', '~1')).join('');
}

function catalog(text, side) {
  if (typeof text !== 'string') throw new TypeError('Pass JSON text for ' + side);
  const starts = [0];
  for (const match of text.matchAll(/\r\n?|\n/g)) starts.push(match.index + match[0].length);
  function line(offset) {
    let lo = 0, hi = starts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return lo + 1;
  }
  const errors = [];
  let tree;
  const plain = text.replace(/^\uFEFF/, ' ');
  try {
    tree = parseTree(plain, errors, { disallowComments: true, allowTrailingComma: false });
  } catch {
    throw new CatalogError(side, 1, 'Invalid or deeply nested JSON');
  }
  if (errors.length) throw new CatalogError(side, line(errors[0].offset), printParseErrorCode(errors[0].error));
  if (tree?.type !== 'object') throw new CatalogError(side, 1, 'Expected a JSON object');
  try { JSON.parse(plain); } catch { throw new CatalogError(side, 1, 'Invalid JSON'); }

  function index(node, path, start = node.offset) {
    const row = { type: node.type, line: line(start), value: node.value };
    if (path.length > 100) throw new CatalogError(side, row.line, 'Maximum depth is 100');
    if (!node.children) return row;
    row.items = new Map();
    for (const [i, child] of node.children.entries()) {
      const [key, value] = node.type === 'array' ? [i, child] : [child.children[0].value, child.children[1]];
      if (row.items.has(key)) throw new CatalogError(side, line(child.offset), 'Duplicate key ' + pointer([...path, key]));
      row.items.set(key, index(value, [...path, key], child.offset));
    }
    return row;
  }
  return index(tree, []);
}

/** Compare two complete JSON texts, keeping JSON Pointer paths and original line numbers. */
export function check(sourceText, targetText, { syntax = 'auto' } = {}) {
  if (!syntaxes.includes(syntax)) throw new TypeError('Unknown syntax ' + syntax);
  const source = catalog(sourceText, 'source');
  const target = catalog(targetText, 'target');
  const issues = [];
  let checked = 0;

  function walk(a, b, path, parentLine) {
    function report(code, fields = {}) {
      issues.push({
        code, severity: code === 'extra' ? 'warning' : 'error', path, pointer: pointer(path),
        line: b?.line ?? parentLine, sourceLine: a?.line ?? null,
        sourceType: a?.type, targetType: b?.type, ...fields
      });
    }
    if (!a) return report('extra');
    if (b && a.type !== b.type) {
      checked++;
      return report('type');
    }
    if (a.items?.size || (b && a.items)) {
      for (const [k, child] of a.items) walk(child, b?.items.get(k), [...path, k], b?.line ?? parentLine);
      if (b) for (const [k, child] of b.items) {
        if (!a.items.has(k)) walk(null, child, [...path, k], b.line);
      }
      return;
    }
    checked++;
    if (!b) return report('missing');
    if (a.type !== 'string') return;
    if (a.value.trim() && !b.value.trim()) return report('blank');
    const problem = compareMessages(a.value, b.value, syntax);
    if (problem) report(problem.code, problem);
  }
  walk(source, target, [], 1);
  return { checked, issues };
}
