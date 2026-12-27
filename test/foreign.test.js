import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../lib/check.js';
import { compareLinks } from '../lib/links.js';

const usual = { ja: '設定を保存', el: 'Αποθήκευση', es: 'Guardar', he: 'שמירה', sr: 'Сачувај', ko: '저장' };
const json = texts => JSON.stringify({ ...texts });
const found = (locale, pairs, size = 5) => {
  const list = [...pairs, ...Array(size).fill(['Save', usual[locale]])];
  return check(json(list.map(pair => pair[0])), json(list.map(pair => pair[1])), { locale }).issues.filter(issue => issue.code === 'foreign').map(issue => [issue.pointer, ...issue.unexpected]);
};

test('finds words in the letters of another language', () => {
  assert.deepEqual(found('ja', [['Please contact your administrator.', '管理者に 문의してください。']]), [['/0', '문의']]);
  assert.deepEqual(found('es', [['It may take some time', 'La exportación შეიძლება tardar']]), [['/0', 'შეიძლება']]);
  assert.deepEqual(found('el', [['Next visual', 'הבא חזותי']]), [['/0', 'הבא חזותי']]);
  assert.deepEqual(check(json(['a b', 'c', 'd', 'e', 'f']), json(["管理者に 문의","設定","設定","設定","設定"]), { locale: 'ja' }).issues.filter(issue => issue.code === 'foreign').map(issue => issue.severity), ['warning']);
});
test('knows letters that belong there', () => {
  // A name of a language, a sign, the same letters in the original, Latin names and Chinese signs in Korean.
  assert.deepEqual(found('es', [['Greek', 'Ελληνικά'], ['Simplified Chinese', '简体中文'], ['Bengali', 'বাংলা'], ['HH:MM.uuu', 'HH:MM.μμμ'], ['Size', '5 μm'], ['Shrug (╯°□°)', '(黃 ° □ °) 黃'], ['Type Привет', 'Escribe Привет']]), []);
  assert.deepEqual(found('ja', [['Open GitHub', 'GitHub を開く'], ['Kana', 'カタカナ']]), []);
  assert.deepEqual(found('ko', [['Law', '법(法律)']]), []);
  // Serbian has two alphabets. What is common in a file is normal.
  assert.deepEqual(found('sr', [['Close', 'Затвори']]), []);
  assert.deepEqual(found('es', Array(6).fill(['Close', 'Закрыть'])), []);
  assert.deepEqual(found('ja', [['Contact', '문의']], 2), []);
});
test('finds broken Markdown links', () => {
  const broken = (...texts) => compareLinks(...texts)?.unexpected ?? [];
  assert.deepEqual(broken('More [here](https://a.b/c)', 'Mehr [hier] (https://a.b/c)'), ['[hier] (https://a.b/c)']);
  assert.deepEqual(broken('Go to [%s](%s)', 'Aller à [% s] (% s)'), ['[% s] (% s)']);
  assert.deepEqual(broken('Go to [%s](%s)', '访问 [%s]（%s）'), ['[%s]（%s）']);
  assert.deepEqual(broken('Mail [us](mailto:a@b.c)', 'Écrivez [nous](mailto: a@b.c)'), ['[nous](mailto: a@b.c)']);
  assert.deepEqual(broken('[a](https://a.b/x_(y)) and [b]({url})', '[ç]({url}) ve [d](https://a.b/x_(y))'), []);
  assert.deepEqual(broken('See [this](/a "Title")', 'Bak [bu](/a "Başlık")'), []);
  assert.deepEqual(broken('List [x] (y)', 'Liste [x] (y)'), []);
  assert.deepEqual(broken('See [this](/a)', 'Bak'), []);
});
