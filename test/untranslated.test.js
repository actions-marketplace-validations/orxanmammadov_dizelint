import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../lib/check.js';
import { looksUntranslated } from '../lib/untranslated.js';
import { progress } from '../lib/pairs.js';

test('ordinary sentences count, names and technical text do not', () => {
  for (const text of ['Forgot your password?', 'Showing {{from}} to {{to}} of <b>:total</b> entries', 'All rights reserved', 'sent by {name}',
    '{n, plural, one {# file was deleted} other {# files were deleted}}']) assert.ok(looksUntranslated(text, ' ' + text), text);
  for (const text of ['Email', 'QR Code', 'Save changes', 'M/d/yyyy HH:mm:ss', '{used} / {total}', 'https://example.com/some/long/path', '<a href="x y z">Google Cloud</a>',
    '`npm run build`', 'user@example.com', '%s of %d', '{n, plural, one {#} other {#}}', '{kind, select, small {S} large {L} other {{kind}}}', '{n, plural, offset:1 =0 {Email} few {{name}} other {# Email}}', 'use foo_bar.baz/qux', '']) assert.ok(!looksUntranslated(text, text), text);
  assert.ok(!looksUntranslated('Read the manual', 'Kılavuzu oku'));
});
test('needs two known and different languages', () => {
  const text = JSON.stringify({ a: 'Forgot your password?', b: 'Email' });
  const run = (sourceLocale, locale) => check(text, text, { sourceLocale, locale }).issues.map(i => i.code + i.severity + i.pointer);
  assert.deepEqual(run('en', 'tr'), ['untranslatedwarning/a']);
  for (const pair of [['en', 'en-GB'], ['en', undefined], [undefined, 'tr'], []]) assert.deepEqual(run(...pair), []);
  assert.deepEqual(progress(check(text, text, { sourceLocale: 'en', locale: 'tr' })), { ready: 1, checked: 2 });
});
test('another problem of the same message is reported alone', () => {
  const issues = check('{"a":"{n, plural, one {bad text here}}"}', '{"a":"{n, plural, one {bad text here}}"}', { sourceLocale: 'en', locale: 'tr' }).issues;
  assert.deepEqual(issues.map(i => i.code), ['icu']);
});
