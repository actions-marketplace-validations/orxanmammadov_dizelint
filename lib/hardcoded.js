// Finds texts that are written in the code itself, so that no language can translate them:
// <button>Save</button>, placeholder="Your name" or toast.error('Could not save').

import { simpleTokens } from './tokens.js';
import { isTest, withoutValues } from './usage.js';
import { HOLE, asksNative, nativeLanguage, readNative } from './native.js';

const files = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?)$/i;
const shownAttributes = /^(?:title|alt|placeholder|label|aria-(?:label|description|placeholder|roledescription|valuetext)|helper-?text|error-?message|empty-?text|tooltip|sub-?title|heading|description)$/i;
// Code is the same in every language, and the others hold the original of a text that has a key.
const closedElements = /^(?:script|style|code|pre|kbd|samp|var|textarea|noscript|math|Code\w*|Trans|Translate|Translation|T|FormattedMessage|FormattedHTMLMessage|i18n|i18n-t|I18nT|I18n)$/;
const empty = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;
const shows = /(?:^|[^\w$.])(?:(?:window\.)?(?:alert|confirm)|window\.prompt|(?:this\.)?\$?(?:toast|toastr|toaster|snackbar|message|notification|notify)(?:\.(?:success|error|warning|warn|info|loading|show|add|open|message))?|(?:enqueue|show|open|add|push)(?:Toast|Snackbar|Snack|Notification|Alert)|show(?:Success|Error|Warning|Info)(?:Message|Toast)?)\(\s*$/;
const entities = { apos: "'", '#39': "'", '#x27': "'", quot: '"', amp: '&', nbsp: ' ', '#160': ' ', lt: '<', gt: '>', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', copy: '©', times: '×', middot: '·', bull: '•', rarr: '→', larr: '←' };
const decode = text => text.replace(/&(#?\w+);/g, (all, name) => entities[name] ?? (/^#/.test(name) ? all : ' '));
const tidy = text => decode(text).replace(/\s+/g, ' ').trim();
const escapes = { n: '\n', t: ' ', r: '' };
const unescape = text => text.replace(/\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|([\s\S]))/gi, (_, a, b, c) => c === undefined ? String.fromCodePoint(Math.min(parseInt(a ?? b, 16), 0x10ffff)) : escapes[c] ?? c);

const spare = /(?<![\w$])(?:\$?tc?|\$?translate|__|getMessage)\([^()]*\)\s*(?:\|\||\?\?)\s*$/;
// `Hello ${name}` without its values.
function withoutHoles(text) {
  let result = '';
  for (let at = 0; at < text.length;) {
    if (text[at] === '\\') { result += text.slice(at, at + 2); at += 2; continue; }
    if (text[at] !== '$' || text[at + 1] !== '{') { result += text[at++]; continue; }
    let depth = 1;
    for (at += 2; at < text.length && depth; at++) {
      const string = /^(['"])(?:\\.|(?!\1)[^\\\n])*\1/.exec(text.slice(at));
      if (string) at += string[0].length - 1;
      else if (text[at] === '{') depth++;
      else if (text[at] === '}') depth--;
    }
    result += HOLE;
  }
  return result;
}

// Hide a part of a file. Every place stays the same.
const blank = part => part.replace(/[^\n]/g, ' ');

// Take PHP and the directives out of a Blade file, and leave its HTML and {{ … }}.
function withoutBlade(code) {
  code = code.replace(/\{\{--[\s\S]*?--\}\}|<\?(?:php|=)[\s\S]*?\?>|@php\b(?!\s*\()[\s\S]*?@endphp|\{!![\s\S]*?!!\}|@verbatim|@\{\{[\s\S]*?\}\}/g, blank);
  const directive = /(?<![\w@.])@\w+(\s*\()?/g;
  for (let match; (match = directive.exec(code));) {
    let end = directive.lastIndex;
    if (match[1]) for (let depth = 1, quote; end < code.length && depth; end++) {
      const char = code[end];
      if (quote) { if (char === '\\') end++; else if (char === quote) quote = undefined; }
      else if (char === "'" || char === '"') quote = char;
      else if (char === '(') depth++;
      else if (char === ')') depth--;
    }
    // "@click" and "@if (…)" inside a tag look the same, but Vue writes "=" behind it.
    if (code[end] === '=') continue;
    code = code.slice(0, match.index) + blank(code.slice(match.index, end)) + code.slice(end);
    directive.lastIndex = end;
  }
  return code;
}

/**
 * All texts that a file shows by itself: [{ index, text, place, from, end, as }]. "place" is an attribute or a call, if it is one.
 * code.slice(from, end) is the text, and "as" says what it is there: a text between tags, an attribute, or a string in code.
 */
export function readTexts(path, code) {
  const found = [], blade = /\.blade\.php$/i.test(path);
  function add(index, raw, place, as = 'text', name) {
    const from = index + /^\s*/.exec(raw)[0].length, trimmed = raw.trim();
    if (!trimmed) return;
    found.push({ index: from, text: tidy(as === 'string' || as === 'native' ? unescape(trimmed) : trimmed), place, from, end: from + trimmed.length, as, name });
  }
  if (nativeLanguage(path)) {
    readNative(path, code, (from, raw, { place, as, own }) => { add(from, raw, place, as); if (own && raw.trim()) found.at(-1).own = true; });
    return found;
  }
  if (blade) code = withoutBlade(code);
  const jsx = /\.(?:[cm]?jsx?|tsx|astro)$/i.test(path);
  let lost = 0;

  // A string in quotes. Returns the place behind it, or the next line for one that never ends.
  function skipString(at) {
    const quote = code[at];
    for (let i = at + 1; i < code.length; i++) {
      if (code[i] === '\\') i++;
      else if (code[i] === quote) return i + 1;
      else if (code[i] === '\n' && quote !== '`') return i;
      else if (quote === '`' && code[i] === '$' && code[i + 1] === '{') i = script(i + 2, true) - 1;
    }
    return code.length;
  }

  // Follow code up to the "}" that closes it. "place" is set where the value of the code is shown.
  function script(at, inside, place, limit = code.length) {
    let depth = 0, last = '', word = '';
    // The strings that can be the value: 'a', x ? 'a' : 'b', x && 'a'.
    let ready = place !== undefined, candidate;
    const settle = char => {
      if (candidate && (char === undefined || /[:|}?]/.test(char))) add(...candidate);
      candidate = undefined;
    };
    while (at < limit) {
      const char = code[at];
      if (/\s/.test(char)) { at++; continue; }
      if (char === '/' && code[at + 1] === '/') { const end = code.indexOf('\n', at); at = end < 0 ? limit : end; continue; }
      if (char === '/' && code[at + 1] === '*') { const end = code.indexOf('*/', at + 2); at = end < 0 ? limit : end + 2; continue; }
      if (char === "'" || char === '"' || char === '`') {
        const end = skipString(at), own = code.slice(at + 1, end - 1), text = char === '`' && own.includes('${') ? withoutHoles(own) : own;
        settle(char);
        {
          // t('key') || 'Text' has a translation already.
          if (ready && depth === 0 && spare.test(code.slice(Math.max(0, at - 160), at))) candidate = undefined;
          else if (ready && depth === 0) candidate = [at + 1, text, place, 'string'];
          else {
            const call = shows.exec(code.slice(Math.max(0, at - 60), at));
            if (call && /^\s*[,)]/.test(code.slice(end, end + 40))) add(at + 1, text, call[0].replace(/^[^\w$]/, '').replace(/\(\s*$/, '') + '()', 'string');
          }
        }
        at = end; last = '"'; word = ''; ready = false;
        continue;
      }
      if (depth === 0) settle(char);
      if (/[\w$\u0080-\uffff]/.test(char)) {
        const end = /[\w$\u0080-\uffff]+/y;
        end.lastIndex = at;
        word = end.exec(code)[0]; at += word.length; last = 'a'; ready = false;
        continue;
      }
      const operand = last === '' || /[(,=:?[!&|{};+*%~^<>-]/.test(last) || (last === 'a' && /^(?:return|typeof|case|default|in|of|do|else|void|delete|await|yield)$/.test(word));
      if (char === '/' && operand) {
        const regex = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y;
        regex.lastIndex = at;
        const match = regex.exec(code);
        if (match) { at += match[0].length; last = '"'; ready = false; continue; }
      }
      if (char === '<' && jsx && (operand || last === ')') && /[A-Za-z>]/.test(code[at + 1] ?? '') && lost < 200) {
        const before = found.length, end = element(at, limit);
        if (end) { at = end; last = '"'; ready = false; continue; }
        found.length = before; lost++;
      }
      if (char === '(' || char === '[' || char === '{') {
        // (x ? 'a' : 'b') is still the value.
        if (!(char === '(' && ready)) depth++;
        else { at++; last = char; continue; }
      } else if (char === '}' && !depth && inside) return at + 1;
      else if ((char === ')' || char === ']' || char === '}') && depth) depth--;
      const two = code.slice(at, at + 2);
      ready = place !== undefined && depth === 0 && (two === '&&' || two === '||' || two === '??' || (char === '?' && code[at + 1] !== '.') || char === ':');
      at += ['&&', '||', '??', '?.', '=>'].includes(two) ? 2 : 1;
      last = two === '=>' ? '=' : char;
    }
    settle();
    return at;
  }

  // An element of JSX. Returns the place behind it, or 0 if this is something else, such as a type.
  function element(at, limit) {
    const name = /<([A-Za-z][\w$.:-]*)?/y;
    name.lastIndex = at;
    const tag = name.exec(code)[1] ?? '', from = found.length;
    at = name.lastIndex;
    // <Select<string> value=…>
    if (tag && code[at] === '<') { const types = /<[^()<>;]*(?:<[^()<>;]*>[^()<>;]*)*>/y; types.lastIndex = at; if (!types.exec(code)) return 0; at = types.lastIndex; }
    let quiet = closedElements.test(tag.split('.').at(-1));
    const attribute = /\s*(?:(\/?>)|\/\*[\s\S]*?\*\/|\/\/[^\n]*|\{(?=\s*(?:\/\*[\s\S]*?\*\/\s*)?\.\.\.)|([A-Za-z_$@:][\w$.:@-]*)(?:\s*=\s*(?=(["'{<])))?)/y;
    for (;;) {
      attribute.lastIndex = at;
      const match = attribute.exec(code);
      if (!match || match[0] === '') return 0;
      at = attribute.lastIndex;
      if (match[1] === '/>') { if (quiet) found.length = from; return at; }
      if (match[1]) break;
      if (match[0].endsWith('{') && !match[2]) { at = script(at, true, undefined, limit); continue; }
      const shown = shownAttributes.test(match[2] ?? '') ? match[2] : undefined;
      if (match[3] === '{') at = script(at + 1, true, shown, limit);
      else if (match[3] === '<') { at = element(at, limit); if (!at) return 0; }
      else if (match[3]) {
        const end = code.indexOf(match[3], at + 1);
        if (end < 0) return 0;
        if (shown) add(at + 1, code.slice(at + 1, end), shown, 'attribute', match.index + match[0].indexOf(match[2]));
        if (match[2] === 'translate' && code.slice(at + 1, end) === 'no') quiet = true;
        at = end + 1;
      }
    }
    if (/\.astro$/i.test(path) && empty.test(tag)) return at;
    while (at < limit) {
      const char = code[at];
      if (char === '{') at = script(at + 1, true, null, limit);
      else if (char === '<') {
        const close = /<\/\s*([A-Za-z][\w$.:-]*)?\s*>/y;
        close.lastIndex = at;
        const match = close.exec(code);
        if (match) {
          if ((match[1] ?? '') !== tag) return 0;
          if (quiet) found.length = from;
          return close.lastIndex;
        }
        if (code.startsWith('<!--', at)) { const end = code.indexOf('-->', at); if (end < 0) return 0; at = end + 3; continue; }
        at = element(at, limit);
        if (!at) return 0;
      } else {
        const next = /[<{]/g;
        next.lastIndex = at;
        const end = next.exec(code)?.index ?? limit, text = code.slice(at, end);
        // A type such as "<T>(x: T) => …" is not an element. JSX allows these two only in quotes.
        if (/[>}]/.test(text) && !/\.astro$/i.test(path)) return 0;
        add(at, text, null);
        at = end;
      }
    }
    return 0;
  }

  // HTML with the additions of Vue, Svelte and Angular.
  function markup(at, limit, svelte) {
    const open = [];
    const quiet = () => open.some(one => one.quiet);
    const expression = (from, to, place) => {
      // "name | translate" is a filter.
      const own = code.slice(from, to);
      if (/\|\s*(?:translate|transloco|i18n|t)\b/.test(own)) return;
      const keep = found.length;
      script(from, false, place, to);
      if (quiet()) found.length = keep;
    };
    while (at < limit) {
      if (code.startsWith('<!--', at)) { const end = code.indexOf('-->', at); if (end < 0) return; at = end + 3; continue; }
      if (code[at] === '<' && /[A-Za-z/]/.test(code[at + 1] ?? '')) {
        const close = /<\/\s*([A-Za-z][\w.:-]*)\s*>/y;
        close.lastIndex = at;
        const end = close.exec(code);
        if (end) {
          const i = open.findLastIndex(one => one.tag === end[1]);
          if (i >= 0) open.length = i;
          at = close.lastIndex;
          continue;
        }
        const name = /<([A-Za-z][\w.:-]*)/y;
        name.lastIndex = at;
        const tag = name.exec(code)?.[1];
        if (!tag) { at++; continue; }
        at = name.lastIndex;
        const own = { tag, quiet: closedElements.test(tag) }, texts = [];
        let closed = false;
        const attribute = /\s*(?:(\/?>)|(\{)|([^\s=>/{"']+)(?:\s*=\s*(?:(["'{])|([^\s>"'{]+)))?)|\s*[/"']/y;
        while (at < limit) {
          attribute.lastIndex = at;
          const match = attribute.exec(code);
          if (!match) { at++; continue; }
          at = attribute.lastIndex;
          if (match[1]) { closed = match[1] === '/>'; break; }
          if (match[2]) { at = script(at, true, undefined, limit); continue; }
          if (!match[3]) continue;
          if (/^(?:i18n|translate|transloco|v-t|data-i18n(?:-key)?|\[translate\])$/.test(match[3]) && match[5] !== 'no') own.quiet = true;
          const bound = /^(?:v-bind:|:|\[(?:attr\.)?)/.exec(match[3])?.[0], plain = match[3].slice(bound?.length ?? 0).replace(/\]$/, '');
          const place = shownAttributes.test(plain) ? plain : undefined;
          if (match[4] === '{') { at = script(at, true, svelte ? place : undefined, limit); continue; }
          // <div title="x" i18n-title>
          if (match[3].startsWith('i18n-')) own['no ' + match[3].slice(5)] = true;
          if (!match[4]) continue;
          const end = code.indexOf(match[4], at);
          if (end < 0) return;
          if (match[3] === 'translate' && code.slice(at, end) !== 'no') own.quiet = true;
          if (place && !(svelte && code.slice(at, end).includes('{'))) texts.push([at, end, place, !!bound, match.index + match[0].indexOf(match[3])]);
          at = end + 1;
        }
        for (const [from, to, place, bound, name] of texts) {
          if (own['no ' + place] || quiet()) continue;
          if (bound) expression(from, to, place);
          else if (!/\{\{|\$\{/.test(code.slice(from, to))) add(from, code.slice(from, to), place, 'attribute', name);
        }
        if (/^(?:script|style|textarea)$/i.test(tag) && !closed) {
          const rest = new RegExp('</' + tag + '\\s*>', 'gi');
          rest.lastIndex = at;
          const end = rest.exec(code);
          if (!end) return;
          if (/^script$/i.test(tag) && !/\.html?$/i.test(path)) script(at, false, undefined, end.index);
          at = rest.lastIndex;
        } else if (!closed && !empty.test(tag)) open.push(own);
        continue;
      }
      if (svelte ? code[at] === '{' : code.startsWith('{{', at)) {
        if (svelte) {
          if (/[#:/@]/.test(code[at + 1])) at = script(at + 2, true, undefined, limit);
          else { const keep = found.length; at = script(at + 1, true, null, limit); if (quiet()) found.length = keep; }
        } else {
          const end = code.indexOf('}}', at);
          if (end < 0) return;
          expression(at + 2, end, null);
          at = end + 2;
        }
        continue;
      }
      const next = svelte ? /[<{]/g : /<(?=[A-Za-z/!])|\{\{/g;
      next.lastIndex = at + 1;
      const end = Math.min(next.exec(code)?.index ?? limit, limit);
      // Angular has "@if (x) {" between the elements.
      if (!quiet()) for (const part of /\.html?$/i.test(path) ? code.slice(at, end).matchAll(/(?:@let\s[^;]*;|@(?:if|else|for|switch|case|default|empty|defer|placeholder|loading|error)\b[^{}()]*(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)[^{}]*)?\{|\}|\$\{[^}]*\})|([^@}$]+|[@$])/g) : [{ 1: code.slice(at, end), index: 0 }]) if (part[1]) add(at + part.index, part[1], null);
      at = end;
    }
  }

  if (/\.vue$/i.test(path)) {
    const block = /<template(?=[\s>])[^>]*>/.exec(code), end = code.lastIndexOf('</template>');
    if (block && end > block.index && !/lang=/.test(block[0])) markup(block.index + block[0].length, end, false);
    for (const match of code.matchAll(/<script[^>]*>/g)) { const end = code.indexOf('</script>', match.index); if (end > 0) script(match.index + match[0].length, false, undefined, end); }
  } else if (/\.svelte$/i.test(path)) markup(0, code.length, true);
  else if (/\.html?$/i.test(path)) {
    // Other pages, such as documentation, are not part of an app.
    if (/\{\{|\*ng[A-Z]|\$\{|^\s*@if\b/m.test(code) && !/<html|<!doctype|\{%/i.test(code)) markup(0, code.length, false);
  } else if (/\.astro$/i.test(path)) {
    const head = /^\s*---\r?\n[\s\S]*?\n---/.exec(code)?.[0].length ?? 0;
    markup(head, code.length, true);
  } else if (blade) markup(0, code.length, false);
  else script(0, false);
  return found.sort((a, b) => a.index - b.index);
}

const word = /\p{L}[\p{L}\p{M}'’]*/gu;
// A path, a class, a variable or an address, but not "and/or".
const technical = /^(?:\S*(?:[_\\=#@$<>{}[\]|~]|:\/\/|\/\S*\/|\w\.\w|\p{Ll}\p{Lu}|\p{L}\d|\d\p{L})\S*|[\p{Ll}\d-]+)$/u;

/** How often the texts of the project write a word in lower case, less how often in upper case inside a sentence, as names are. */
export function vocabulary(texts) {
  const words = new Map();
  const count = (one, n) => words.set(one, (words.get(one) ?? 0) + n);
  for (const text of texts) {
    let inside = false;
    for (const [one] of text.matchAll(word)) {
      const lower = one === one.toLowerCase();
      if (one.length > 1 && lower) count(one, 1);
      else if (inside && /^\p{Lu}\p{Ll}+$/u.test(one)) count(one.toLowerCase(), -1);
      inside = lower;
    }
  }
  return words;
}

/** Would a translator have something to do here? "translated" is set if the catalog has the same text. */
export function isText(text, known, translated = false) {
  if (text.includes(HOLE)) {
    // "3 files" needs a translator, and "3px" or "3 x 4" does not.
    const plain = text.replaceAll(HOLE, ' ').replace(/\s+/g, ' ').trim(), own = plain.match(word)?.filter(one => one.length > 1) ?? [];
    if (!/\s/.test(text) || /^(?:https?:|\/)/.test(text)) return false;
    return own.length > 1 ? isText(plain, known, translated) : own.length === 1 && own[0].length > 2 && (known.get(own[0].toLowerCase()) ?? 0) > 0;
  }
  const words = text.match(word)?.filter(one => one.length > 1) ?? [];
  if (!words.length || text.length > 2000 || /[{}<>]|=>|\w="|^\w+\(|^(?:https?|mailto):/.test(text)) return false;
  if (!/\s/.test(text) && (technical.test(text) || /^\//.test(text) || text === text.toUpperCase())) return false;
  const lower = words.filter(one => /^\p{Ll}/u.test(one) && !/\p{Lu}/u.test(one));
  // "text-sm font-bold" is a list of classes.
  if (words.length > 1 && lower.length === words.length && /(?:^|\s)[\w[\]:]+-[\w[\]:-]+(?:\s|$)/.test(text) && !/[.,!?]/.test(text)) return false;
  if (words.length > 1 && lower.length) return true;
  // "Save" and "Sign In" are words, "GitHub" and "Docker Hub" are names.
  return words.every(one => (known.get(one.toLowerCase()) ?? 0) >= (translated ? 0 : 1)) && !/^[\p{Lu}\d]{2,4}$/u.test(text);
}

// "openid email profile" or "tag in [...]" shows what to type, so it stays the same.
const sample = text => /[=&|"\\]|\bexample\.|^\S+,\S+$/.test(text) || (/^[^\p{Lu}]+$/u.test(text) && !/[.…?!]$/.test(text));
// Does this file show translated texts? Without any, a package has no translations at all, such as a website for the documentation.
const translates = /\bi18n[.'"]|useI18n|i18nKey|useTranslat|useIntl|formatMessage|defineMessages|(?<![\w$.])\$?tc?\(\s*['"`]|\btranslate\(|\|\s*translate\b|transloco|paraglide|\$_\(/;

// Documentation and samples are not translated.
const samples = /(?:^|\/)(?:examples?|previews?|(?:[\w]+-)?docs?|demos?|playground)\//;
const nativeTests = /(?:^|\/)(?:androidTest|\w+Tests|integration_test)\//;
const isIgnored = /(?:hardcoded|dizelint)[- ]ignore/;
const punctuation = /^[-•–]\s+|\s*[:*…]+$|\s*\.{3}$/g;

/** The texts of the catalogs that readSources() gives, for indexHardcoded(). */
export function catalogOf(sources) {
  const catalog = [];
  for (const [source, node] of sources) (function walk(node, path) {
    if (node.items?.size) for (const [key, child] of node.items) walk(child, [...path, key]);
    else if (node.type === 'string') catalog.push([path.join('.'), node.value, source]);
  })(node, []);
  return catalog;
}

/** Collects the texts: add(path, code) for each file, then finish(). "catalog" is a list of [key, text, source]. */
export function indexHardcoded(catalog) {
  // Keys that code does not hold by chance.
  const special = new Set(catalog.map(([key]) => key).filter(key => /\w[._ ]\w/.test(key)));
  const all = [], folders = new Set(), seen = new Map();
  return {
    add(path, code) {
      if (/(?:^|\/)package\.json$/.test(path)) folders.add(path.slice(0, -12));
      const native = nativeLanguage(path) !== undefined || /\.blade\.php$/i.test(path);
      if ((!native && !files.test(path)) || isTest(path) || nativeTests.test(path)) return;
      let found;
      // Code that is nested this deep is not written by hand.
      try { found = readTexts(path, code); } catch (error) { if (!(error instanceof RangeError)) throw error; return; }
      seen.set(path, native ? asksNative.test(code) && 'native' : translates.test(code) || [...code.matchAll(/(['"`])([\w-]+(?:[._ ][\w-]+)+)\1/g)].some(match => special.has(match[2])));
      let line = 1, start = 0, before = '';
      const lines = [];
      for (const entry of found) {
        for (let next; (next = code.indexOf('\n', start)) >= 0 && next < entry.index;) { before = code.slice(start, next); start = next + 1; line++; }
        const end = code.indexOf('\n', start);
        if (!isIgnored.test(before) && !isIgnored.test(code.slice(start, end < 0 ? undefined : end))) lines.push({ file: path, line, text: entry.text, ...(entry.place && { place: entry.place }), ...(entry.own && { own: true }), from: entry.from });
      }
      all.push(...lines);
    },
    /**
     * Texts that the catalog has already get their "keys".
     * "left" are the packages without any translated text. They are left out, unless "every" is set.
     */
    finish({ every = false, ignored = () => false } = {}) {
      const packageOf = path => {
        for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) if (folders.has(path.slice(0, at + 1))) return path.slice(0, at);
        return '';
      };
      const packages = new Map();
      for (const [path, uses] of seen) { const own = packageOf(path), count = packages.get(own) ?? [0, 0]; count[0]++; if (uses) count[1] += uses === 'native' ? Infinity : 1; packages.set(own, count); }
      const without = new Set([...packages].filter(([, [total, uses]]) => !every && uses < total * 0.03).map(([own]) => own));
      const known = vocabulary(catalog.map(([, text]) => text)), keys = new Map(), exact = new Map();
      for (const [key, text, source] of catalog) {
        const own = tidy(text);
        if (!own) continue;
        keys.set(own, [...keys.get(own) ?? [], key]);
        const apple = /\.(?:strings|stringsdict|xcstrings)$/i.test(source ?? ''), general = simpleTokens(own, { objects: apple }).reverse().reduce((text, { raw, offset }) => text.slice(0, offset) + HOLE + text.slice(offset + raw.length), own);
        if (general !== own) keys.set(general, [...keys.get(general) ?? [], key]);
        exact.set(own, [...exact.get(own) ?? [], { key, source }]);
      }
      // "%lld items" is the key of "\(count) items", so the variables of a key do not matter here.
      const names = new Set(catalog.map(([key]) => tidy(withoutValues(key))));
      const texts = all.filter(({ file, text, own }) => !ignored(file) && !(own && names.has(text))).map(({ own: _, ...entry }) => {
        const own = keys.get(entry.text) ?? keys.get(entry.text.replace(punctuation, ''));
        // "entries" have exactly this text, so --fix can use them.
        return own ? { ...entry, keys: own, entries: exact.get(entry.text) ?? [] } : entry;
      }).filter(({ text, place, keys }) => isText(text, known, !!keys) && (keys || !/placeholder/i.test(place ?? '') || !sample(text))).map(entry => entry.text.includes(HOLE) ? { ...entry, text: entry.text.replaceAll(HOLE, '{…}'), filled: true } : entry);
      const left = new Map(), aside = file => without.has(packageOf(file)) || (!every && samples.test(file));
      for (const { file } of texts) if (without.has(packageOf(file))) left.set(packageOf(file), (left.get(packageOf(file)) ?? 0) + 1);
      return { texts: texts.filter(({ file }) => !aside(file)), left, files: seen.size };
    }
  };
}
