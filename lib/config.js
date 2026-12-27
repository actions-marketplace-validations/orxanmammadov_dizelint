import { posix } from 'node:path';
import { rules, syntaxes } from './check.js';

const texts = value => Array.isArray(value) && value.every(item => typeof item === 'string' && item);
const text = value => typeof value === 'string' && value !== '';
const settings = {
  folders: [texts, 'a list of folders'], sourceLanguage: [text, 'a language tag'], syntax: [text, 'a message syntax'],
  only: [texts, 'a list of rules'], ignore: [texts, 'a list of patterns'], baseline: [text, 'a file'], code: [texts, 'a list of folders'],
  strict: [value => typeof value === 'boolean', 'true or false']
};

export function parseConfig(raw, file) {
  let config;
  try { config = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { throw new Error(file + ' is not valid JSON'); }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error(file + ' must contain an object');
  for (const [key, value] of Object.entries(config)) {
    if (key === '$schema') continue;
    if (!Object.hasOwn(settings, key)) throw new Error(file + ': unknown setting "' + key + '", choose from ' + Object.keys(settings).join(', '));
    const [valid, expected] = settings[key];
    if (!valid(value)) throw new Error(file + ': "' + key + '" must be ' + expected);
  }
  const wrong = config.only?.find(code => !rules.includes(code));
  if (wrong) throw new Error(file + ': unknown rule "' + wrong + '", choose from ' + rules.join(', '));
  if (config.syntax && !syntaxes.includes(config.syntax)) throw new Error(file + ': unknown syntax "' + config.syntax + '"');
  return config;
}

/**
 * Build a test for ignored paths. "*" stays inside one folder and "**" crosses folders.
 * A pattern without "/" matches a file or folder name anywhere. A matching folder hides its contents.
 */
export function ignoring(patterns = []) {
  const regexes = patterns.map(pattern => {
    const clean = posix.normalize(pattern.replaceAll('\\', '/')).replace(/\/$/, '');
    const body = clean.replace(/\*\*\/|\*\*|[*?]|[.+^${}()|[\]\\]/g, part =>
      ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[part] ?? '\\' + part);
    return new RegExp('^' + (clean.includes('/') ? '' : '(?:.*/)?') + body + '(?:/.*)?$');
  });
  return path => regexes.some(regex => regex.test(path));
}
