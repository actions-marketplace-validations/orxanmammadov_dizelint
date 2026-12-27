// Finds words of another language inside a translation, which translation programs leave behind: "管理者に 문의してください".
// Only the letters are compared, so a Spanish word in a French text stays unnoticed.
const scripts = ['Cyrillic', 'Greek', 'Arabic', 'Hebrew', 'Han', 'Kana', 'Hangul', 'Thai', 'Lao', 'Khmer', 'Myanmar', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Tibetan', 'Georgian', 'Armenian', 'Ethiopic'];
const letters = name => name === 'Kana' ? '[\\p{Script=Hiragana}\\p{Script=Katakana}ー]' : '[\\p{Script=' + name + '}\\p{M}]';
const first = name => name === 'Kana' ? '[\\p{Script=Hiragana}\\p{Script=Katakana}]' : '\\p{Script=' + name + '}';
const runs = new RegExp(scripts.map(name => '(' + first(name) + letters(name) + '*(?: ' + first(name) + letters(name) + '*)*)').join('|'), 'gu');
const own = { Jpan: ['Han', 'Kana'], Kore: ['Hangul', 'Han'], Hans: ['Han'], Hant: ['Han'], Cyrl: ['Cyrillic'], Grek: ['Greek'], Arab: ['Arabic'], Hebr: ['Hebrew'], Thai: ['Thai'], Laoo: ['Lao'], Khmr: ['Khmer'], Mymr: ['Myanmar'], Deva: ['Devanagari'],
  Beng: ['Bengali'], Guru: ['Gurmukhi'], Gujr: ['Gujarati'], Orya: ['Oriya'], Taml: ['Tamil'], Telu: ['Telugu'], Knda: ['Kannada'], Mlym: ['Malayalam'], Sinh: ['Sinhala'], Tibt: ['Tibetan'], Geor: ['Georgian'], Armn: ['Armenian'], Ethi: ['Ethiopic'] };

function expected(locale) {
  try { return own[new Intl.Locale(locale.replaceAll('_', '-')).maximize().script] ?? []; } catch { return []; }
}

// "Greek" is often translated as "Ελληνικά", so that everybody finds their own language.
let names;
function namesLanguage(source) {
  if (!names) {
    const english = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' }), all = [...'abcdefghijklmnopqrstuvwxyz'];
    names = new Set(['bengali', ...all.flatMap(a => all.map(b => english.of(a + b)?.toLowerCase())).filter(Boolean)]);
  }
  return names.has(source.replace(/^(?:simplified|traditional)\s|\(.*|[,:].*/gis, '').trim().toLowerCase());
}

const read = text => /[^\0-\u036f\u2000-\u2bff]/.test(text) ? [...text.matchAll(runs)].map(match => ({ script: scripts[match.slice(1).findIndex(Boolean)], text: match[0] })) : [];

/** "texts" has { source, value, … } for every translated text of a file. Returns [entry, words] for texts with words in other letters than the rest. */
export function foreignWords(texts, locale) {
  if (texts.length < 5) return [];
  const total = new Map(), seen = [];
  for (const entry of texts) {
    const found = read(entry.value);
    if (!found.length) continue;
    seen.push([entry, found]);
    for (const script of new Set(found.map(one => one.script))) total.set(script, (total.get(script) ?? 0) + 1);
  }
  // Serbian and others have two alphabets, so the file itself tells which letters are normal here.
  const usual = new Set(expected(locale ?? '')), most = Math.max(texts.length < 30 ? 1 : 3, texts.length * 0.02);
  return seen.flatMap(([entry, found]) => {
    // One letter is a sign, as in "μ", "HH:MM:ss.μμμ" or "(╯°□°)", or a look-alike.
    let words = found.filter(({ script, text }) => !usual.has(script) && total.get(script) <= most && new Set(text.match(/\p{L}/gu)).size > 1);
    if (!words.length) return [];
    const known = new Set(read(entry.source).map(one => one.script));
    words = words.filter(({ script }) => !known.has(script));
    return words.length && !namesLanguage(entry.source) ? [[entry, [...new Set(words.map(one => one.text))]]] : [];
  });
}
