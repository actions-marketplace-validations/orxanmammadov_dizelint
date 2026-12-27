// Finds texts that are written in Swift, Kotlin, Java, Dart and PHP code, and in the screens of Android apps.
const languages = { swift: 'swift', kt: 'kotlin', kts: 'kotlin', java: 'java', dart: 'dart', php: 'php', xml: 'xml' };
const screens = /(?:^|\/)(?:res\/(?:layout|menu|xml|navigation)[^/]*\/[^/]+|AndroidManifest)\.xml$/;
const generated = /\.(?:g|freezed|gr|mocks)\.dart$|(?:^|\/)(?:app_localizations|messages)\w*\.dart$/;
/** Which of these languages is this file? */
export const nativeLanguage = path => {
  const own = languages[path.slice(path.lastIndexOf('.') + 1).toLowerCase()];
  return (own === 'xml' && !screens.test(path)) || generated.test(path) || /\.blade\.php$/i.test(path) ? undefined : own;
};
/** Does this file ask for a translated text? */
export const asksNative = /\bR\.string\.|@string\/|LocalizedString|String\(\s*localized:|\bText\(\s*"|AppLocalizations|\bl10n\b|\.tr\b|\bS\.(?:of|current)\b|(?<![\w$])(?:__|trans|trans_choice)\(|@lang\(/;

const calls = {
  // SwiftUI looks these texts up by themselves, so they are fine if the catalog has them as a key.
  swiftOwn: /(?:(?:^|[^\w.])(?:Text|Button|Label|TextField|SecureField|Toggle|Picker|Section|Link|Menu|NavigationLink|DisclosureGroup|GroupBox|Stepper|LabeledContent|ContentUnavailableView|ProgressView|Tab)\(\s*|\.(?:navigationTitle|navigationBarTitle|help|alert|confirmationDialog|accessibilityLabel|accessibilityHint)\(\s*)$/,
  swift: /(?:\.(?:text|title|placeholder|placeholderString|prompt|messageText|informativeText|toolTip|subtitle|accessibilityLabel|accessibilityHint)\s*=\s*|(?:setTitle|UIAlertAction|UIAlertController|UIBarButtonItem|UITabBarItem|NSMenuItem|addButton|addItem)\(\s*(?:(?:title|withTitle):\s*)?)$/,
  kotlin: /(?:(?:^|[^\w.])(?:Text|BasicText)\(\s*(?:text\s*=\s*)?|\bcontentDescription\s*=\s*|\.(?:text|hint|title|subtitle|error|summary)\s*=\s*|(?:^|[^\w])(?:setText|setTitle|setMessage|setHint|setPositiveButton|setNegativeButton|setNeutralButton|setContentDescription|setSummary|setSubtitle|setError|setContentTitle|setContentText|showSnackbar)\(\s*|\b(?:Toast\.makeText|Snackbar\.make)\([^"]*,\s*)$/,
  dart: /(?:(?:^|[^\w.])(?:Text|SelectableText|TextSpan)\(\s*(?:text:\s*)?|\b(?:labelText|hintText|helperText|errorText|tooltip|semanticsLabel|semanticLabel|label|title|subtitle|message):\s*)$/,
  php: /(?:->with\(\s*(['"])(?:success|error|status|message|warning|info|notice)\1\s*,\s*|(?:^|[^\w>:$])flash\(\s*(?:(['"])\w+\2\s*,\s*)?)$/
};
calls.java = calls.kotlin;
const attribute = /\s(?:android|app):(text|hint|contentDescription|title|summary|label|subtitle|dialogTitle|dialogMessage|helperText|placeholderText|tooltipText|textOn|textOff)="([^"@?][^"]*)"/g;

/** The strings of a file, without the ones in comments: [{ from, end, holes }]. "holes" are the places of values. "hidden" gets the comments. */
function literals(code, language, hidden = []) {
  const found = [], single = language === 'dart' || language === 'php', long = ['swift', 'kotlin', 'dart', 'java'].includes(language);
  // Skip a value inside a string, up to its closing bracket.
  function value(at, close) {
    const open = close === ')' ? '(' : '{';
    for (let depth = 1; at < code.length; at++) {
      if (code[at] === '"' || (single && code[at] === "'")) at = string(at) - 1;
      else if (code[at] === open) depth++;
      else if (code[at] === close && !--depth) return at + 1;
    }
    return at;
  }
  function string(at, own) {
    const quote = code[at], triple = long && code.startsWith(quote.repeat(3), at), raw = language === 'dart' && /(?<!\w)r$/.test(code.slice(Math.max(0, at - 2), at));
    const from = at + (triple ? 3 : 1);
    const holes = [];
    for (at = from; at < code.length;) {
      if (triple ? code.startsWith(quote.repeat(3), at) : code[at] === quote) {
        if (own) found.push({ from, end: at, holes });
        return at + (triple ? 3 : 1);
      }
      if (code[at] === '\n' && !triple && language !== 'php') return at;
      if (code[at] === '\\' && !raw) {
        if (language === 'swift' && code[at + 1] === '(') { const start = at; at = value(at + 2, ')'); holes.push([start, at]); } else at += 2;
      } else if (code[at] === '$' && language !== 'swift' && language !== 'java' && !raw && !(language === 'php' && quote === "'")) {
        const start = at, name = /^\$[A-Za-z_]\w*/.exec(code.slice(at, at + 80));
        at = code[at + 1] === '{' ? value(at + 2, '}') : at + (name?.[0].length ?? 1);
        if (at > start + 1) holes.push([start, at]);
      } else if (code[at] === '{' && code[at + 1] === '$' && language === 'php' && quote === '"') {
        const start = at;
        at = value(at + 1, '}');
        holes.push([start, at]);
      } else at++;
    }
    return at;
  }
  for (let at = 0; at < code.length;) {
    const char = code[at];
    if (char === '/' && code[at + 1] === '/' || (char === '#' && language === 'php' && code[at + 1] !== '[')) { const end = code.indexOf('\n', at), start = at; at = end < 0 ? code.length : end; hidden.push([start, at]); }
    else if (char === '/' && code[at + 1] === '*') { const end = code.indexOf('*/', at + 2), start = at; at = end < 0 ? code.length : end + 2; hidden.push([start, at]); }
    else if (char === '"' || (char === "'" && single)) at = string(at, true);
    // 'a' and '"' are characters.
    else if (char === "'") at = /^'(?:\\.[^'\n]{0,6}|[^\\'\n]{1,2})'/.exec(code.slice(at, at + 10))?.[0].length + at || at + 1;
    else at++;
  }
  return found;
}

/** The code with nothing but spaces in its strings and comments. Every place stays the same. */
export function skeleton(path, code) {
  const hidden = [], strings = literals(code, nativeLanguage(path), hidden).map(({ from, end }) => [from, end]);
  let result = '', at = 0;
  for (const [from, end] of [...hidden, ...strings].sort((a, b) => a[0] - b[0])) if (from >= at) { result += code.slice(at, from) + code.slice(from, end).replace(/[^\n]/g, ' '); at = end; }
  return result + code.slice(at);
}

/** Stands for a value inside a text. */
export const HOLE = '\u0001';

// A preview in Compose shows sample texts to developers only.
function previews(code) {
  const found = [];
  for (const { index } of code.matchAll(/@\w*Preview\w*\b/g)) {
    const start = code.indexOf('{', code.indexOf('fun ', index));
    if (start < index) continue;
    let depth = 0, at = start;
    for (; at < code.length; at++) if (code[at] === '{') depth++; else if (code[at] === '}' && !--depth) break;
    found.push([index, at]);
  }
  return found;
}

/** Calls add(from, raw, { place, as, own }) for each text. "own" are texts that are looked up by themselves. */
export function readNative(path, code, add) {
  const language = nativeLanguage(path);
  if (language === 'xml') {
    const visible = code.replace(/<!--[\s\S]*?-->/g, part => part.replace(/[^\n]/g, ' '));
    for (const match of visible.matchAll(attribute)) add(match.index + match[0].length - 1 - match[2].length, match[2], { place: match[1], as: 'android' });
    return;
  }
  const hidden = language === 'kotlin' ? previews(code) : [];
  for (const { from, end, holes } of literals(code, language)) {
    if (end === from || hidden.some(([start, stop]) => from > start && from < stop)) continue;
    const quotes = code[from - 2] === code[from - 1] && code[from - 3] === code[from - 1] ? 3 : 1;
    const before = code.slice(Math.max(0, from - quotes - 120), from - quotes).replace(/\/\/[^\n]*\n/g, '\n');
    const own = language === 'swift' && calls.swiftOwn.test(before), match = own ? calls.swiftOwn.exec(before) : calls[language].exec(before);
    if (!match) continue;
    // "a" + b is a part of a text, and 'key'.tr() asks for one.
    if (/^\s*(?:\+|\.[a-zA-Z])/.test(code.slice(end + quotes, end + quotes + 20))) continue;
    const text = match[0], name = /(\w+)\s*[:=]\s*$/.exec(text)?.[1] ?? (/(\w+)\([^()]*$/.exec(text)?.[1] ?? 'text') + '()';
    let raw = code.slice(from, end);
    for (const [start, stop] of holes.reverse()) raw = raw.slice(0, start - from) + HOLE + raw.slice(stop - from);
    add(from, raw, { place: name, as: 'native', own });
  }
}
