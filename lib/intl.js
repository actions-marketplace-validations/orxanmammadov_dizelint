// next-intl: const t = useTranslations('cart') tells that t('title') is the text cart.title.
const quoteAll = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const isIntl = text => /\b(?:from|import|require\()\s*["'](?:next-intl|use-intl)(?:\/[\w-]+)?["']/.test(text);
const hook = /(?<![\w$.])(?:use|get)Translations(?:<[^<>()]*>)?\(/g;
const methods = '(?:\\.(?:rich|markup|raw|has))?';

/** The places of all { } in a file of code, or null if they cannot be told. */
let lastText, lastBlocks;
export function blocksOf(text) {
  // The same file is asked for several times in a row.
  if (text !== lastText) [lastText, lastBlocks] = [text, readBlocks(text)];
  return lastBlocks;
}
function readBlocks(text) {
  const open = [], all = [[0, text.length]];
  for (let i = 0; i < text.length; i++) {
    const char = text[i], next = text[i + 1];
    if (open.at(-1) === '`' && char !== '`' && !(char === '$' && next === '{')) { if (char === '\\') i++; continue; }
    if (char === '`') { if (open.at(-1) === '`') open.pop(); else open.push('`'); continue; }
    if (char === '$' && next === '{' && open.at(-1) === '`') { open.push(++i); continue; }
    if (char === '/' && next === '*') { i = text.indexOf('*/', i + 2) + 1; if (!i) return null; continue; }
    if (char === '/' && next === '/' && text[i - 1] !== ':') { while (i < text.length && text[i] !== '\n') i++; continue; }
    // An apostrophe can belong to a text between tags.
    if ((char === '"' || char === "'") && !/[\p{L}\p{N}]/u.test(text[i - 1] ?? '')) { i += /^(["'])(?:(?!\1)[^\\\n]|\\.)*\1/.exec(text.slice(i, i + 5000))?.[0].length - 1 || 0; continue; }
    if (char === '/' && /[(,=:[!&|?]\s*$/.test(text.slice(Math.max(0, i - 20), i))) { i += /^\/(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\//.exec(text.slice(i, i + 500))?.[0].length - 1 || 0; continue; }
    if (char === '{') open.push(i);
    else if (char === '}') { const start = open.pop(); if (typeof start !== 'number') return null; all.push([start, i + 1]); }
  }
  return open.length ? null : all;
}
export const smallest = (blocks, index) => blocks.reduce((best, one) => one[0] <= index && index < one[1] && one[1] - one[0] < best[1] - best[0] ? one : best, blocks[0]);

// Every place that gives a name to a function that translates: { name, range, space }. Without a space, nobody can tell which texts it has.
function readNames(text, blocks) {
  const found = [];
  for (const { index, 0: start } of text.matchAll(hook)) {
    const from = index + start.length, given = /^\s*(?:(["'`])([\w.-]+)\1\s*,?\s*)?\)/.exec(text.slice(from, from + 300)), object = given ? null : /^\s*\{([^{}]*)\}\s*,?\s*\)/.exec(text.slice(from, from + 600));
    const before = text.slice(Math.max(0, index - 200), index), name = /\b(?:const|let|var)\s+([\w$]+)\s*(?::[^=;\n]+)?=\s*(?:await\s+)?$/.exec(before);
    if (!name) continue;
    const own = { name: name[1], range: smallest(blocks, index), at: index - before.length + name.index, end: from + (given ?? object)?.[0].length };
    if (given) { own.space = given[2] ?? ''; if (given[2]) own.place = [from + given[0].indexOf(given[1]) + 1, given[2].length]; else own.none = from; }
    else if (object) {
      const value = /\bnamespace\s*:\s*(["'`])([\w.-]+)\1/.exec(object[1]);
      if (value) { own.space = value[2]; own.place = [from + object[0].indexOf(value[0]) + value[0].length - 1 - value[2].length, value[2].length]; }
      else if (!/\bnamespace\b|\.\.\./.test(object[1])) own.space = '';
    }
    found.push(own);
  }
  return found;
}
// Other places that give the same name to something else, such as a parameter.
export function readOthers(text, blocks, name, known) {
  const own = quoteAll(name), found = [];
  for (const { index } of text.matchAll(new RegExp('\\b(?:const|let|var)\\s+(?:' + own + '\\s*[:=]|[{[][^{}[\\]=]*(?<![\\w$.])' + own + '\\s*[,}\\]])', 'g'))) if (!known.some(one => one.at === index)) found.push({ name, range: smallest(blocks, index) });
  for (const match of text.matchAll(new RegExp('([(,{]\\s*)' + own + '\\s*(?=[,:)}=?])(?:[^()]|\\([^()]*\\)){0,400}?\\)\\s*(?::[^{;()]{0,200}?)?(=>\\s*\\{?|\\{)|(?<![\\w$.])' + own + '\\s*=>\\s*\\{?', 'g'))) {
    const end = match.index + match[0].length;
    // A call such as f(t) before the => of another function.
    if (/\b(?:if|while|switch|for)\s*\([^(]*$/.test(text.slice(Math.max(0, match.index - 80), match.index + (match[1]?.length ?? 0)))) continue;
    const body = match[0].endsWith('{') ? blocks.find(([start]) => start === end - 1) : null, around = smallest(blocks, match.index);
    // t: TFunction<'cart'> or t: ReturnType<typeof useTranslations<'cart'>>
    const typed = new RegExp('(?<![\\w$.])' + own + '\\??\\s*:\\s*(?:TFunction|(?:Awaited<\\s*)?ReturnType<\\s*typeof\\s+(?:use|get)Translations)<\\s*["\']([\\w./-]+)["\']\\s*[,>]').exec(match[0]);
    found.push({ name, range: body ?? [match.index, around[1]], at: match.index + (match[1]?.length ?? 0), parameter: true, ...(typed && { typed: typed[1] }) });
  }
  return found;
}

/** Every place in this file that gives a function this name. */
export function giversIn(text, name) {
  const blocks = blocksOf(text);
  if (!blocks) return [{ name, range: [0, text.length] }];
  const own = readNames(text, blocks).filter(one => one.name === name);
  return [...own, ...readOthers(text, blocks, name, own)];
}

/** The places of a name in quotes that is no path and no property. */
export const namesOf = (text, name) => [...text.matchAll(new RegExp('(["\'`])' + quoteAll(name) + '\\1(?!\\s*:)', 'g'))].map(({ index }) => index).filter(index => !/(?:from|import|namespace\s*:)\s*$|\(\s*$|\w=\s*$/.test(text.slice(Math.max(0, index - 40), index)));

/**
 * The calls that ask for a key. "ways" has pairs [old, new] of paths as arrays, "holds" tells if a text is below the old one.
 * Returns { edits: [[start, end, value]], left: [index], settled, open }: "settled" has the quotes that are known to be this key or another one,
 * "open" the names that a call such as t(item.label) can ask for.
 */
export function inIntl(text, ways, holds, passed = []) {
  const edits = [], left = [], open = new Set(), settled = new Set(), blocks = blocksOf(text), known = readNames(text, blocks ?? [[0, text.length]]);
  const names = new Set(known.map(one => one.name)), extra = [];
  // Without a hook of its own, a file can get "t" from another one.
  for (const [, name] of text.matchAll(new RegExp('(?<![\\w$.])(t(?:[A-Z]\\w*)?)' + methods + '\\(', 'g'))) names.add(name);
  for (const name of names) {
    const own = known.filter(one => one.name === name), givers = [...own, ...readOthers(text, blocks ?? [[0, text.length]], name, own)], moved = new Map();
    for (const giver of givers) if (giver.parameter) giver.space = passed.find(one => one.name === name && one.at === giver.at)?.space;
    const place = new RegExp('(?<![\\w$.])' + quoteAll(name) + methods + '(\\(\\s*)([^()"\'`,;]*[?:]\\s*(?:(["\'`])[^"\'`]*\\3\\s*:\\s*)?)?$');
    const giverOf = index => {
      if (!blocks) return givers.length === 1 || givers.every(one => one.space !== undefined && one.space === givers[0].space) ? givers[0] : { range: [0, 0] };
      return givers.filter(({ range }) => range[0] <= index && index < range[1]).sort((a, b) => (a.range[1] - a.range[0]) - (b.range[1] - b.range[0]))[0] ?? { range: [0, 0] };
    };
    const asked = new Set();
    for (const match of text.matchAll(/(["'`])([\p{L}\p{N}_.-]+)(?=\1|\$\{)/gu)) {
      const lead = place.exec(text.slice(Math.max(0, match.index - 160), match.index));
      if (!lead) continue;
      const giver = giverOf(match.index), key = match[2], start = match.index + 1, whole = text[start + key.length] === match[1];
      const below = rest => rest.startsWith('.') && holds(rest.slice(1), whole);
      if (giver.space === undefined) {
        if (ways.some(([old]) => old.some((_, i) => { const end = old.slice(i).join('.'); return (key === end && whole) || (key.startsWith(end + '.') && below(key.slice(end.length))); }))) { left.push(start); settled.add(match.index); }
        continue;
      }
      settled.add(match.index);
      const lead2 = giver.space ? giver.space + '.' : '';
      for (const [old, now] of ways) {
        const from = old.join('.'), to = now.join('.'), short = from.slice(lead2.length);
        if (!from.startsWith(lead2) || !short || !(key === short ? whole : key.startsWith(short) && below(key.slice(short.length)))) continue;
        if (to.startsWith(lead2) && to.length > lead2.length) edits.push([start, start + short.length, to.slice(lead2.length)]);
        else if (lead[2] || giver.parameter) left.push(start);
        else { if (!moved.has(giver)) moved.set(giver, []); moved.get(giver).push([start, start + short.length, now]); asked.add(match.index - lead[0].length); }
        break;
      }
    }
    // The text went to another group, so the page needs a second function for it.
    for (const [giver, calls] of moved) {
      const now = calls[0][2], space = now.slice(0, -1).join('.'), last = now.at(-1), [start, end] = [giver.at, giver.end];
      const uses = [...text.slice(giver.range[0], giver.range[1]).matchAll(new RegExp('(?<![\\w$.\'"`-])' + quoteAll(name) + '(?![\\w$\'"`-])', 'g'))].map(({ index }) => index + giver.range[0]).filter(index => index < start || index >= end);
      const change = value => giver.place ? value.slice(0, giver.place[0] - start) + space + value.slice(giver.place[0] - start + giver.place[1]) : null;
      if (!space || !giver.place) { left.push(...calls.map(([at]) => at)); continue; }
      if (blocks && uses.length === calls.length && uses.every(index => asked.has(index))) {
        edits.push([giver.place[0], giver.place[0] + giver.place[1], space], ...calls.map(([from, to]) => [from, to, last]));
        continue;
      }
      const tail = /^;?[ \t]*(?=\r?\n|$)/.exec(text.slice(end, end + 200)), line = text.slice(text.lastIndexOf('\n', start - 1) + 1, start);
      if (!tail || line.trim()) { left.push(...calls.map(([at]) => at)); continue; }
      const word = now.at(-2).replace(/(?:^|[-_])(\p{L})/gu, (_, letter) => letter.toUpperCase()).replace(/[^\p{L}\p{N}]/gu, '');
      let fresh = 't' + word;
      for (let i = 2; new RegExp('(?<![\\w$])' + quoteAll(fresh) + '(?![\\w$])').test(text) || extra.includes(fresh); i++) fresh = 't' + word + i;
      extra.push(fresh);
      const stop = end + (text[end] === ';' ? 1 : 0), eol = /\r\n/.test(text) ? '\r\n' : '\n';
      edits.push([stop, stop, eol + line + change(text.slice(start, stop)).replace(new RegExp('^(\\w+\\s+)' + quoteAll(name)), '$1' + fresh)]);
      for (const [from, to] of calls) {
        const call = text.lastIndexOf(name, text.lastIndexOf('(', from));
        edits.push([call, call + name.length, fresh], [from, to, last]);
      }
    }
    // t(item.label) can ask for a text that the file names in another place, and t(`${group}.title`) for many.
    const near = giver => giver.space === undefined || ways.some(([old]) => old.join('.').startsWith(giver.space ? giver.space + '.' : ''));
    const built = [...text.matchAll(new RegExp('(?<![\\w$.])' + quoteAll(name) + methods + '\\(\\s*(?:([\\p{L}$_])|`([^`]*\\$\\{[^`]*)`)', 'gu'))].filter(({ index }) => near(giverOf(index)) && giverOf(index).space !== undefined);
    for (const match of built) {
      const { space } = giverOf(match.index), ends = ways.map(([old]) => old.join('.')).filter(old => old.startsWith(space ? space + '.' : '')).map(old => old.slice(space ? space.length + 1 : 0));
      if (match[2] !== undefined) { const parts = match[2].split(/\$\{[^{}]*\}/); if (/\w/.test(parts.join('')) && ends.some(end => new RegExp('^' + parts.map(quoteAll).join('.+') + '$').test(end))) left.push(match.index); }
      else for (const end of ends) { open.add(end); for (const index of namesOf(text, end)) if (!settled.has(index)) left.push(index); }
    }
  }
  return { edits, left, settled, open };
}
