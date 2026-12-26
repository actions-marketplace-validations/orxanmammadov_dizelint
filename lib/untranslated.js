// Markup, code, links and variables stay the same in every language.
const fixed = /<[^<>]*>|&\w+;|`[^`]*`|https?:\S+|\S+@\S+|\{\{[^{}]*\}\}|[$%#]?\{\s*[\p{L}\p{N}_.-]*\s*\}|%\(\w+\)\w|%(?:\d+\$|\[\d+\])?[a-z]\b|(?<![\p{L}\p{N}]):\w+/gu;
// "{count, plural, one {" is syntax too, but the words inside the branches count.
const branches = /\{\s*[^{},]+,\s*(?:plural|selectordinal|select)\s*,(?:\s*offset:\d+)?|(?<=[,}]\s*)(?:=\d+|[\p{L}\p{N}_-]+)\s*(?=\{)/gu;
const word = /(?<![\p{L}\p{N}_./-])\p{L}[\p{L}’']*(?![\p{L}\p{N}_/-]|\.\p{L})/gu;

/**
 * Was a text copied from the source? Names and shared words such as "Email" or
 * "QR Code" are legitimate, so two ordinary lowercase words are required.
 */
export function looksUntranslated(source, target) {
  if (source.trim() !== target.trim()) return false;
  const icu = /,\s*(?:plural|selectordinal|select)\s*,/.test(source);
  const text = (icu ? source.replace(branches, ' ') : source).replace(fixed, ' ');
  const ordinary = (text.match(word) ?? []).filter(w => /^\p{Ll}{2}/u.test(w) && !/^(.)\1+$/u.test(w));
  return ordinary.length > 1;
}

/** "en-GB" may repeat "en", and an unknown language gives no reason to complain. */
export function differentLanguages(a, b) {
  return !!a && !!b && a.split(/[-_]/)[0].toLowerCase() !== b.split(/[-_]/)[0].toLowerCase();
}
