// Finds opposites that got the same translation, as in "Hotkeys enabled" and "Hotkeys disabled".
// Left out are words that many languages do not tell apart, such as "download" and "upload" or "from" and "to".
const pairs = `enable disable|enables disables|enabled disabled|enabling disabling|show hide|shows hides|shown hidden|allow deny|allow block|allowed denied|allowed blocked|start stop|started stopped|before after
minimum maximum|min max|add remove|added removed|open close|opened closed|lock unlock|locked unlocked|left right|top bottom|up down|ascending descending|increase decrease|first last|expand collapse|connect disconnect
connected disconnected|follow unfollow|mute unmute|muted unmuted|subscribe unsubscribe|pin unpin|online offline|incoming outgoing|older newer|oldest newest|next previous|archive unarchive|install uninstall
activate deactivate|active inactive|include exclude|included excluded|accept reject|accept decline|accepted rejected|accepted declined|approve reject|approved rejected|horizontal vertical|succeeded failed|valid invalid
read unread|select deselect|undo redo|ban unban|publish unpublish|assign unassign|required optional|encrypt decrypt|mount unmount|above below|greater less|more less|height width|yes no|on off`.split(/[|\n]/).map(pair => pair.split(' '));
const opposites = new Map();
for (const [a, b] of pairs) for (const [one, other] of [[a, b], [b, a]]) opposites.set(one, [...opposites.get(one) ?? [], other]);
const word = new RegExp('(?<![\\p{L}\\p{N}_])(?:' + [...opposites.keys()].join('|') + ')(?![\\p{L}\\p{N}_])', 'giu');
const like = (text, model) => model === model.toUpperCase() ? text.toUpperCase() : model[0] === model[0].toUpperCase() ? text[0].toUpperCase() + text.slice(1) : text;

/** "texts" is a Map of English text → { value, … }. Returns the entries that share a translation with their opposite, as [entry, other]. */
export function sameOpposites(texts) {
  const found = [];
  for (const [source, entry] of texts) {
    if (source.length > 300 || source.startsWith('@:') || !/\p{L}/u.test(entry.value)) continue;
    const others = [...source.matchAll(word)].flatMap(({ 0: own, index }) => opposites.get(own.toLowerCase()).map(other => source.slice(0, index) + like(other, own) + source.slice(index + own.length)));
    // A text that was not translated is reported as such.
    const other = others.find(text => texts.get(text)?.value === entry.value && entry.value !== text && entry.value !== source);
    if (other !== undefined) found.push([entry, texts.get(other)]);
  }
  return found;
}
