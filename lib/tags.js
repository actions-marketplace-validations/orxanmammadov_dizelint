const tag = /<(\/?)([\p{L}\d][\p{L}\d_.-]*)((?:\s[^<>]*)?)\/?>/gu;
const html = new Set(('a abbr b bdi bdo big blockquote button cite code dd del details dfn div dl dt em ' +
  'font h1 h2 h3 h4 h5 h6 hr i img input ins kbd label li mark ol p pre q s samp section small span ' +
  'strike strong sub summary sup table tbody td th thead tr tt u ul var').split(' '));

function read(message) {
  const found = [];
  for (const [, slash, name] of message.matchAll(tag)) {
    const id = html.has(name.toLowerCase()) ? name.toLowerCase() : name;
    // Line breaks follow the layout of each language.
    if (id.toLowerCase() !== 'br' && id !== 'wbr') found.push({ id: '<' + slash + id + '>', name: id, slash });
  }
  return found;
}

/** Compare markup by name. Attributes and order may change; prose such as "<token>" is ignored. */
export function compareTags(source, target, repeats) {
  if (source === target || (!source.includes('<') && !target.includes('<'))) return null;
  const a = read(source), b = read(target);
  const closed = new Set([...a, ...b].filter(t => t.slash).map(t => t.name));
  const count = tags => {
    const counts = new Map();
    for (const { id, name } of tags) {
      if (html.has(name) || closed.has(name)) counts.set(id, repeats ? 1 : (counts.get(id) ?? 0) + 1);
    }
    return counts;
  };
  const x = count(a), y = count(b);
  const without = (p, q) => [...p].flatMap(([id, n]) => Array(Math.max(0, n - (q.get(id) ?? 0))).fill(id));
  const missing = without(x, y), unexpected = without(y, x);
  return missing.length || unexpected.length ? { code: 'tag', missing, unexpected } : null;
}
