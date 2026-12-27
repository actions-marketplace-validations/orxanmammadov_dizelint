import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../lib/check.js';
import { compareNumbers } from '../lib/numbers.js';

const found = (source, target) => { const issue = compareNumbers(source, target); return issue && [issue.missing.join(), issue.unexpected.join()]; };

test('finds a number that the translation changed', () => {
  assert.deepEqual(found('Use at least 8 characters', 'En az 6 karakter kullan'), ['8', '6']);
  assert.deepEqual(found('This is usually 143 for STARTTLS and 993 for SSL', 'Yleensä 142 STARTTLS ja 993 SSL'), ['143', '142']);
  assert.deepEqual(found('Java 1.8 or later is needed', 'Java 1.6 veya üstü gerekir'), ['1.8', '1.6']);
  assert.deepEqual(found('Rotate 90°', 'چرخش ۱۸۰ درجه'), ['90', '180']);
  assert.deepEqual(found('Will end in 2 weeks', 'Skończy się za 3 miesiące'), ['2', '3']);
});
test('accepts the ways languages write the same number', () => {
  for (const [source, target] of [
    ['Up to 65,535 characters', 'Bis zu 65.535 Zeichen'], ['Up to 65535 characters', 'Jusqu’à 65 535 caractères'], ['Size 1.5 MB', 'Boyut 1,5 MB'],
    ['Rotate 90°', 'چرخش ۹۰ درجه'], ['Rotate 90°', '९० डिग्री घुमाएँ'], ['Rotate 90°', '旋转９０度'], ['At 6 p.m. sharp', 'Um 18 Uhr'], ['Wait 60 minutes', '1 saat bekle'],
    ['At most 25 megapixels', '不得超过 2500 万像素'], ['32 bits (16.7M colors)', '32 位（1670 万色）'], ['Since 21st July 2025', 'Alates 21.07.25'], ['In the year 2026', 'ในปี 2569'],
    ['Use {0} of 5 files', '{1} von 5 Dateien'], ['Row %1 of %2 cells', '%2 hücreden %1'], ['Read <2>the 5 rules</2>', '<3>5 kuralı</3> oku'], ['See https://a.b/1 for 3 tips', 'https://a.b/2 adresinde 3 ipucu'],
    ['Enter a port (e.g. 8080)', 'Bir port gir (örn. 3000)'], ['Two files and 3 folders', '2 dosya ve 3 klasör'], ['Runs 24/7 for you', '365 gün çalışır'], ['Your 5 items', 'Öğelerin'], ['nplurals=2; plural=(n != 1);', 'nplurals=1; plural=0;'], ['The 85th percentile (five stays)', 'P85: n ≥ 5']
  ]) assert.equal(found(source, target), null, source + ' / ' + target);
});
test('reports it as a warning, and leaves plural forms alone', () => {
  const [issue, ...rest] = check('{"a":"Keep for 30 days","d_one":"1 day left","d_other":"{{n}} days left, 5 at most"}', '{"a":"14 gün sakla","d_one":"2 gün","d_other":"{{n}} gün, en çok 5"}', { locale: 'tr' }).issues;
  assert.deepEqual([issue.code, issue.severity, issue.pointer, issue.missing, issue.unexpected, rest], ['number', 'warning', '/a', ['30'], ['14'], []]);
});
