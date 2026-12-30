// Finds numbers that a translation changed, as in "at least 8 characters" and "en az 6 karakter".
const variables = /https?:\/\/\S+|\{\{[^}]*\}\}|[$#%]?\{[^{}]*\}|%\(\w+\)[a-z]|%\d+\$[-+ 0#,.\d]*[a-z@]|%[-+0#.\d]*(?:l*[diufsxgec]|@)(?![\p{L}])|(?<!\d)%\d+|^\s*\[[\d,*]+\]|\$\d+|<[^<>]*>|&#?\w+;|(?<![\w:]):[a-z_]\w*|\$t\([^)]*\)|\\u[\da-f]{4}/giu;
// "١٥" and "15" are the same number.
const western = text => text.normalize('NFKC').replace(/[^\P{Nd}\d]/gu, char => {
  // Unicode puts the zero of a script at a code that ends with 0 or 6.
  const code = char.codePointAt(0), last = code & 15;
  return String(/\p{Nd}/u.test(String.fromCodePoint(code - last)) ? last : last - 6);
});
// A space only belongs to a number in front of three digits, as in "10 000".
const number = /(?<![A-Za-z_#\d]|\d[.,:٫٬])\d+(?:[.,:'’٫٬/-]\d+|[ \u00a0\u202f]\d{3}(?!\d))*/gu;

function numbers(text) {
  return [...western(text.replace(variables, ' ')).matchAll(number)].map(({ 0: raw, index, input }) => ({ raw, index, runs: raw.match(/\d+/g).map(Number), whole: Number(raw.replace(/\D/g, '')), after: input.slice(index + raw.length, index + raw.length + 12) }));
}

// The same amount in another unit or on another calendar: 60 minutes, 6 p.m., 2026 in Thailand.
const units = [60, 3600, 24, 7, 12, 30, 1000, 1024];
function equal(a, b, source) {
  const [x, y] = [a.whole, b.whole];
  if (x > 1900 && x < 2100 && b.runs.length === 3 && b.runs.includes(x % 100)) return true;
  if (units.some(unit => x === y * unit || y === x * unit)) return true;
  if (/[ap]\.?\s?m\b/i.test(source) && a.runs[0] % 12 === b.runs[0] % 12) return true;
  // "1:1" is "100%".
  if (a.raw === '1:1' && y === 100) return true;
  // "9 折" is a price of 90 percent, so 10 percent off.
  if (/^\s*折/.test(b.after) && [y, y * 10].includes(100 - x)) return true;
  if (x > 1000 && [543, -543, 621, -621, 622, -622].includes(y - x)) return true;
  if (/^\s*[cd][lm]\b/i.test(b.after)) return true;
  // 16.7M is "1670 万" in Chinese and "16,7 млн" in Russian.
  return /^\s*[万萬만億亿억千천]/.test(b.after) && String(x).replace(/0+$/, '') === String(y).replace(/0+$/, '');
}

/** Returns { code, missing, unexpected } if the translation has another number in place of one, otherwise null. */
export function compareNumbers(source, target) {
  // "nplurals=2; plural=(n != 1);" belongs to each language.
  if (!/\d/.test(source) || source.startsWith('nplurals=') || !/\p{Nd}/u.test(target) || !/\p{L}{2}/u.test(source)) return null;
  const from = numbers(source), to = numbers(target);
  // An address, a telephone number or a price in an example may differ.
  if (!from.length || !to.length || from.length > 12 || /\be\.\s?g\.|\beg\b[.:]?|\bexamples?\b|\bsuch as\b|\blike\b|\+\d|24\/7/i.test(source)) return null;
  // "P85" is no number of its own, but it can be the "85th percentile".
  const known = (list, text) => new Set([...list.flatMap(one => [one.whole, ...one.runs]), ...(western(text).match(/\d+/g) ?? []).map(Number)]), here = known(from, source), there = known(to, target);
  // Japanese and Chinese call hexadecimal "base 16".
  const bases = /\b(?:hexa)?decimal|\bhex\b|\bbinary|\boctal/i.test(source);
  const lost = from.filter(one => !there.has(one.whole) && !one.runs.every(run => there.has(run))), found = to.filter(one => !(bases && /^\s*[進进]/.test(one.after)) && !here.has(one.whole) && !one.runs.every(run => here.has(run)));
  if (!lost.length || !found.length || lost.some(a => found.some(b => equal(a, b, source)))) return null;
  return { code: 'number', missing: lost.map(one => one.raw), unexpected: found.map(one => one.raw) };
}
