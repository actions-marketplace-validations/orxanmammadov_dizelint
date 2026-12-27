// Finds Markdown links that a translation broke, as in "[here] (https://…)". People see the brackets and the address then.
const link = /\[[^\]\n]+\]\([^\s()\u200e\u200f]+(?:\([^\s()]*\)[^\s()]*)?(?:\s+"[^"\n]*")?\)/g;
const broken = /\[[^\]\n]+\](?:[ \t\u00a0]+\(|[ \t]*（)[^)）\n]*[)）]|\[[^\]\n]+\]\((?:[\s\u200e\u200f]+[^)\n]*|(?:https?|mailto|tel):\s[^)\n]*|%\s[^)\n]*|[^)\s]*[\u200e\u200f])\)/g;

/** Returns { code, missing, unexpected } if a link of the source is none in the translation, otherwise null. */
export function compareLinks(source, target) {
  if (!source.includes('](') || !target.includes(']')) return null;
  const from = source.match(link) ?? [], to = target.match(link) ?? [];
  const found = from.length > to.length ? (target.match(broken) ?? []).slice(0, from.length - to.length) : [];
  return found.length ? { code: 'link', missing: [], unexpected: found } : null;
}
