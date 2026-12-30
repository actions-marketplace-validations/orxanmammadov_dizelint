// <Head t={t} /> and columns(t): which texts does a function have that a component gets from another one?
const quoteAll = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = name => '(?<![\\w$])' + quoteAll(name) + '(?![\\w$])';
const base = path => path.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '').split('/').at(-1);

/** The end of a text in quotes, or of a bracket, that starts here. */
function skip(text, i) {
  const char = text[i];
  if (char === '"' || char === "'" || char === '`') {
    if (char === "'" && /[\p{L}\p{N}]/u.test(text[i - 1] ?? '')) return i + 1;
    for (let at = i + 1; at < text.length; at++) { if (text[at] === '\\') at++; else if (text[at] === char) return at + 1; else if (text[at] === '\n' && char !== '`') return i + 1; }
    return text.length;
  }
  if (char === '/' && text[i + 1] === '/' && text[i - 1] !== ':') { const end = text.indexOf('\n', i); return end < 0 ? text.length : end; }
  if (char === '/' && text[i + 1] === '*') { const end = text.indexOf('*/', i); return end < 0 ? text.length : end + 2; }
  if ('([{'.includes(char)) { let at = i + 1; while (at < text.length && !')]}'.includes(text[at])) at = skip(text, at); return at + 1; }
  return i + 1;
}
/** The parts between commas, from the inside of a bracket: [[start, end]]. */
function parts(text, start, end) {
  const all = [];
  let from = start;
  for (let i = start; i < end; i = skip(text, i)) if (text[i] === ',') { all.push([from, i]); from = i + 1; }
  if (text.slice(from, end).trim()) all.push([from, end]);
  return all;
}

/** Which function has this parameter? { owner, slot, prop, defaults } or null. */
function ownerOf(text, index, name) {
  // The bracket of the parameters is the last one that is still open here.
  let start = -1;
  for (const { index: at } of text.slice(Math.max(0, index - 1500), index).matchAll(/\(/g)) {
    const open = Math.max(0, index - 1500) + at;
    if (skip(text, open) > index && /(?:function\s*[\w$]*\s*(?:<[^()]*>)?|=\s*(?:async\s*)?(?:<[^()]*>\s*)?|=\s*(?:React\.)?memo(?:<[^()]*>)?\(\s*(?:async\s*)?)$/.test(text.slice(Math.max(0, open - 200), open))) { start = open; break; }
  }
  if (start < 0) return null;
  const slot = parts(text, start + 1, skip(text, start) - 1).findIndex(([from, to]) => from <= index && index < to), [from, to] = parts(text, start + 1, skip(text, start) - 1)[slot] ?? [];
  if (from === undefined) return null;
  const own = text.slice(from, to), lead = own.length - own.trimStart().length;
  let prop = null;
  if (own.trimStart()[0] === '{') {
    const inner = parts(text, from + lead + 1, skip(text, from + lead) - 1).map(([a, b]) => text.slice(a, b).trim());
    if (!inner.includes(name)) return null;
    prop = name;
  } else if (!new RegExp('^\\s*' + quoteAll(name) + '\\s*(?::|$)').test(own)) return null;
  const before = text.slice(Math.max(0, start - 300), start);
  const owner = /\bfunction\s+([\w$]+)\s*(?:<[^()]*>)?$/.exec(before)?.[1] ?? /\b(?:const|let)\s+([\w$]+)\s*(?::[^=;]*)?=\s*(?:(?:React\.)?memo(?:<[^()]*>)?\(\s*)?(?:async\s*)?(?:function\s*[\w$]*\s*)?(?:<[^()]*>\s*)?$/.exec(before)?.[1];
  // memo(function Inner() {}) is known by the name of its constant.
  const outer = /\bconst\s+([\w$]+)\s*(?::[^=;]*)?=\s*(?:React\.)?memo(?:<[^()]*>)?\(\s*function\s+[\w$]+\s*$/.exec(before)?.[1];
  return owner ? { owner: outer ?? owner, slot, prop, standard: new RegExp('export\\s+default\\s+(?:async\\s+)?function\\s+' + quoteAll(owner) + '(?![\\w$])|export\\s+default\\s+(?:(?:React\\.)?memo\\(\\s*)?' + quoteAll(outer ?? owner) + '\\s*[;)\\n]').test(text + '\n') } : null;
}

/** The names of this function in another file, or null if nobody can tell them. */
function namesIn(text, path, { owner, standard }) {
  const names = new Set(), file = quoteAll(base(path));
  for (const [, list, from] of text.matchAll(/\b(?:import|export)\s+(?:type\s+)?([^;'"]*?)\s*from\s*["']([^"']+)["']/g)) {
    const here = new RegExp('(?:^|/)' + file + '(?:\\.[cm]?[jt]sx?)?$').test(from) || /\/index\.\w+$/.test(path) && from.endsWith('/' + path.split('/').at(-2));
    const braces = /\{([^}]*)\}/.exec(list)?.[1] ?? '', first = /^([\w$]+)\s*(?:,|$)/.exec(list)?.[1];
    for (const item of braces.split(',')) {
      const [name, own = name] = item.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
      if (name === owner || (here && standard && name === 'default')) names.add(own);
    }
    if (here && standard && first) names.add(first);
    if (here && /^\*\s+as\b/.test(list)) return null;
  }
  // lazy(() => import('./Head'))
  if (new RegExp('\\b(?:import|require)\\(\\s*["\'`][^"\'`]*(?:/|^)' + file + '["\'`]').test(text)) return null;
  return names;
}

/** What each use of a function gives for this parameter: [{ index, name }], or null if one use does not tell. */
function given(text, name, { slot, prop }) {
  const found = [];
  const fromObject = open => {
    for (const [a, b] of parts(text, open + 1, skip(text, open) - 1)) { const one = new RegExp('^\\s*' + prop + '\\s*(?::\\s*([\\w$]+)\\s*)?$').exec(text.slice(a, b)); if (one) return one[1] ?? prop; }
    return null;
  };
  for (const { index } of text.matchAll(new RegExp(word(name), 'g'))) {
    const before = text.slice(Math.max(0, index - 300), index), after = text.slice(index + name.length, index + name.length + 200), line = before.slice(before.lastIndexOf('\n') + 1);
    // Its declaration, an import, the end of a tag, a note or a text.
    if (/\b(?:function|const|let|class|interface|type)\s+$/.test(before) || /<\/$/.test(before) || /^\s*(?:\*|\/\/|\/\*)/.test(line) || /\/\/ [^"'`]*$/.test(line)) continue;
    if (/\b(?:import|export)\s+(?:type\s+)?(?:[^;'"()=]*[{,\s])?$/.test(before) || /\bexport\s+default\s+$/.test(before)) continue;
    if (/\b(?:from|import)\s*["'][^"']*$/.test(line)) continue;
    if (/["'`]$/.test(before) && /^["'`]/.test(after) || /^\.displayName\b/.test(after) || new RegExp('\\bexport\\s+(?:default|const\\s+[\\w$]+\\s*=)\\s+(?:React\\.)?memo\\(\\s*$').test(before)) continue;
    if (/^\s*(?:<[^<>()]*>)?\(/.test(after) && !/[.]\s*$/.test(before)) {
      const open = text.indexOf('(', index + name.length), own = parts(text, open + 1, skip(text, open) - 1);
      if (own.slice(0, slot + 1).some(([a, b]) => text.slice(a, b).trim().startsWith('...'))) return null;
      const value = own[slot] && text.slice(...own[slot]).trim(), inner = value && prop !== null ? value.startsWith('{') ? fromObject(text.indexOf('{', own[slot][0])) : null : value;
      if (!inner || !/^[\w$]+$/.test(inner)) return null;
      found.push({ index: own[slot][0], name: inner });
    } else if (/<$/.test(before) && prop !== null) {
      let i = index + name.length, value = null;
      for (; i < text.length && text[i] !== '>'; ) {
        const one = /^[\w$-]+(?=\s*=\s*\{)/.exec(text.slice(i, i + 80));
        if (one && /\s/.test(text[i - 1])) {
          const open = text.indexOf('{', i), end = skip(text, open);
          if (one[0] === prop) value = text.slice(open + 1, end - 1).trim();
          i = end;
        } else i = skip(text, i);
      }
      if (!value || !/^[\w$]+$/.test(value)) return null;
      found.push({ index, name: value });
    } else return null;
  }
  return found;
}

/**
 * "texts" has all files of code, "wanted" those with parameters to look at. "giversIn" returns every place of a file that gives a function its name: { name, range, at, space }.
 * Returns path → [{ name, at, space }], with a space for each parameter whose uses all agree.
 */
export function readPassed(texts, wanted, giversIn) {
  const givers = new Map(), known = new Map(), result = new Map();
  const giversOf = (path, name) => { const id = path + '\0' + name; if (!givers.has(id)) givers.set(id, giversIn(texts.get(path), name)); return givers.get(id); };
  const spaceOf = (path, { name, at, space, parameter, typed }, open) => {
    if (space !== undefined) return space;
    if (typed !== undefined) return typed;
    if (!parameter) return null;
    const id = path + '\0' + at;
    if (known.has(id)) return known.get(id);
    // A function that calls itself gives nothing new.
    if (open.includes(id)) return undefined;
    const text = texts.get(path), owner = ownerOf(text, at, name), spaces = new Set();
    if (owner) for (const [file, own] of texts) {
      if (spaces.has(null)) break;
      const names = file === path ? new Set([owner.owner]) : namesIn(own, path, owner);
      if (names === null) { spaces.add(null); break; }
      for (const one of names) {
        const uses = given(own, one, owner);
        if (!uses) { spaces.add(null); break; }
        for (const use of uses) {
          const from = giversOf(file, use.name).filter(({ range }) => range[0] <= use.index && use.index < range[1]).sort((a, b) => (a.range[1] - a.range[0]) - (b.range[1] - b.range[0]))[0];
          const value = from ? spaceOf(file, from, [...open, id]) : null;
          if (value !== undefined) spaces.add(value);
        }
      }
    }
    const value = spaces.size === 1 ? [...spaces][0] : null;
    if (!open.length) known.set(id, value);
    return value;
  };
  for (const path of wanted) {
    const names = new Set([...texts.get(path).matchAll(/(?<![\w$.])(t(?:[A-Z]\w*)?)(?:\.\w+)?\(/g)].map(([, name]) => name)), own = [];
    for (const name of names) for (const giver of giversOf(path, name)) if (giver.parameter) { const space = spaceOf(path, giver, []); if (typeof space === 'string') own.push({ name, at: giver.at, space }); }
    if (own.length) result.set(path, own);
  }
  return result;
}
/** Files beside this one that it imports, by the last part of their path. */
export const importsOf = text => [...text.matchAll(/\bfrom\s*["'](?:\.{1,2}|@|~|src)?\/?([^"']*)["']/g)].map(([, path]) => path);
