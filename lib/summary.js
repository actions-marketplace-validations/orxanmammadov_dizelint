import { progress } from './pairs.js';

const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
function nameOf(code) {
  try { return names.of(code.replaceAll('_', '-')); } catch { return undefined; }
}

/** One row per language. Entries are { label, result } or { label, checked } for an unreadable file. */
export function summarize(entries) {
  const rows = new Map();
  for (const { label, result, checked = 0 } of entries) {
    const row = rows.get(label) ?? { label, name: nameOf(label), files: 0, checked: 0, ready: 0, broken: 0, missing: 0, untranslated: 0, unreadable: 0 };
    rows.set(label, row);
    row.files++;
    if (!result) { row.unreadable++; row.checked += checked; continue; }
    const done = progress(result);
    row.checked += done.checked;
    row.ready += done.ready;
    row.missing += result.issues.filter(i => i.code === 'missing').length;
    row.broken += result.issues.filter(i => i.severity === 'error' && i.code !== 'missing' && !(i.code === 'duplicate' && i.side === 'source')).length;
    row.untranslated += result.issues.filter(i => i.code === 'untranslated').length;
  }
  // Round down, so 100 means that nothing is left.
  for (const row of rows.values()) row.percent = row.checked ? Math.floor(row.ready / row.checked * 100) : row.unreadable ? 0 : 100;
  return [...rows.values()].sort((a, b) => a.percent - b.percent || (a.label < b.label ? -1 : 1));
}

const bar = percent => '█'.repeat(Math.floor(percent / 10)).padEnd(10, '░');
const plain = value => String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');
const note = row => row.unreadable ? row.unreadable + (row.unreadable === 1 ? ' unreadable file' : ' unreadable files') : '';

export function toTable(rows) {
  const lines = [['Language', 'Ready', '', 'Broken', 'Missing', 'Untranslated', ''],
    ...rows.map(row => [plain(row.name ? row.name + ' (' + row.label + ')' : row.label), bar(row.percent), row.percent + '%',
      String(row.broken), String(row.missing), String(row.untranslated), note(row)])];
  const widths = lines[0].map((_, i) => Math.max(...lines.map(line => line[i].length)));
  return lines.map(line => line.map((cell, i) => i > 1 && i < 6 ? cell.padStart(widths[i]) : cell.padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}

export function toMarkdown(rows) {
  const safe = value => plain(value).replace(/[\\`*_{}[\]<>()#+!|&~]/g, char => '&#' + char.codePointAt(0) + ';');
  return ['| Language | Ready | Broken | Missing | Untranslated |', '| --- | --- | ---: | ---: | ---: |',
    ...rows.map(row => '| ' + [row.name ? safe(row.name) + ' · ' + safe(row.label) : safe(row.label),
      bar(row.percent) + ' ' + row.percent + '%', row.broken + (row.unreadable ? ' · ' + note(row) : ''), row.missing, row.untranslated].join(' | ') + ' |')].join('\n');
}
