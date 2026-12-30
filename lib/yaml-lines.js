// Language files are mostly lines such as "key: text", and the library needs seconds for some megabytes of them.
// These lines are read here. "part" reads everything else with the library. Returns null if the file needs it as a whole.
const line = /^( *)(?:([\p{L}\p{N}_](?:[^\n\r\t:#]*[^\n\r\t:# ])?)|"([^"\\\n\r\t]+)"|'([^'\n\r\t]+)'):(?: +([^\n\r]*?))? *\r?$/u;
const double = /^"((?:[^"\\\t]|\\["\\/nrt]|\\u[\da-fA-F]{4})*)"$/, single = /^'((?:[^'\t]|'')*)'$/;
const plain = /^[^\s\-?:,[\]{}#&*!|>'"%@`](?:[^\t:#]|:(?=[^\s])|(?<! )#)*$/;
/** A quoted text from its start on. */
export const quoted = { '"': /"(?:[^"\\]|\\[^])*"/y, "'": /'(?:[^']|'')*'/y };
const escapes = { n: '\n', r: '\r', t: '\t' };
// Another part of the file has to be known for these.
const shared = /(?:^\s*|[:[,{-]\s*)[&*][^\s&*]|<<\s*:/m;

export function readLines(text, part) {
  const root = { type: 'object', items: new Map(), offset: 0, duplicates: [] };
  // The open groups, with the column of their keys.
  const open = [{ node: root, indent: undefined, outer: -1 }];
  const ends = [];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) ends.push(at);
  if (ends.at(-1) !== text.length - 1) ends.push(text.length);
  const startOf = i => i ? ends[i - 1] + 1 : 0, of = i => text.slice(startOf(i), ends[i]);
  const skipped = own => /^\s*(?:#[^\n]*)?$/.test(own), depth = own => /^ */.exec(own)[0].length;
  let started = false;
  for (let i = 0; i < ends.length; i++) {
    const own = of(i);
    if (skipped(own)) { if (/^\s*\t/.test(own)) return null; continue; }
    if (!started && !root.items.size && /^---\s*$/.test(own)) { started = true; continue; }
    const indent = depth(own), match = line.exec(own);
    while (open.length > 1 && indent <= open.at(-1).outer) open.pop();
    const group = open.at(-1);
    group.indent ??= indent;
    if (indent !== group.indent || !match || open.length > 90) return null;
    const [, , bare, two, one, value = ''] = match, name = bare ?? two ?? one, offset = startOf(i) + indent;
    let next = i + 1;
    while (next < ends.length && skipped(of(next))) next++;
    const after = next < ends.length ? of(next) : '', deeper = after && depth(after) > indent, list = after && depth(after) === indent && /^ *-(?:\s|$)/.test(after);
    let child, found;
    if (!value && deeper && line.test(after)) {
      child = { type: 'object', items: new Map(), offset, duplicates: [] };
      open.push({ node: child, indent: undefined, outer: indent });
    } else if (value && !deeper && !list && ((found = plain.exec(value)) || double.test(value) || single.test(value))) {
      const start = offset + own.trimStart().indexOf(':', own.trimStart().startsWith(name) ? name.length : name.length + 2), at = start + 1 + /^ */.exec(text.slice(start + 1, start + 200))[0].length;
      if (!text.startsWith(value, at)) return null;
      const read = found ? (/^(?:null|Null|NULL|~)$/.test(value) ? '' : value) : value[0] === "'" ? value.slice(1, -1).replaceAll("''", "'")
        : value.slice(1, -1).replace(/\\(?:u(.{4})|(.))/g, (_, code, sign) => code ? String.fromCharCode(parseInt(code, 16)) : escapes[sign] ?? sign);
      child = { type: 'string', value: read, offset, span: [at, at + value.length] };
    } else {
      // A longer text, a list or an empty value: up to the next line that is not further in.
      let last = i + 1;
      while (last < ends.length) { const more = of(last); if (more.trim() && depth(more) <= indent && !(!value && /^ *-(?:\s|$)/.test(more) && depth(more) === indent)) break; last++; }
      // Ruby allows that the next lines of a quoted text are not further in.
      if (/^["']/.test(value)) {
        const start = text.indexOf(value, offset + name.length), close = quoted[value[0]];
        close.lastIndex = start;
        const end = start + (close.exec(text)?.[0].length ?? 0);
        while (last < ends.length && ends[last - 1] < end) last++;
      }
      const piece = text.slice(startOf(i), ends[last - 1] + 1);
      if (shared.test(piece)) return null;
      const items = part(piece, startOf(i));
      if (items?.size !== 1 || !items.has(name)) return null;
      child = items.get(name);
      i = last - 1;
    }
    if (group.node.items.has(name)) group.node.duplicates.push({ key: name, first: group.node.items.get(name), again: child });
    group.node.items.set(name, child);
  }
  return root.items.size ? root : null;
}
