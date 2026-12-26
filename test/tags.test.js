import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../lib/check.js';

const tags = (a, b) => check(JSON.stringify({ v: a }), JSON.stringify({ v: b })).issues.filter(i => i.code === 'tag');

test('finds lost, broken and renamed tags as warnings', () => {
  const [lost] = tags('Read <0>terms</0>', 'Şərtləri oxuyun');
  assert.deepEqual([lost.missing, lost.severity], [['<0>', '</0>'], 'warning']);
  assert.deepEqual(tags('<b>Hi</b> {name}', '<b>Salam {name}')[0].missing, ['</b>']);
  assert.deepEqual(tags('<Link>here</Link>', '<Bağlantı>burada</Bağlantı>')[0].unexpected, ['<Bağlantı>', '</Bağlantı>']);
});
test('order, attributes, case and line breaks may differ', () => {
  assert.deepEqual(tags('<a href="/en">a</a> <B>b</B><br>', '<b>b</b> <a href=\'/tr\' title="x">a</a>'), []);
  assert.deepEqual(tags('<icon/> x', 'x <icon />'), []);
});
test('ignores prose in angle brackets and comparisons', () => {
  assert.deepEqual(tags('Go to /login/<organization>', '/login/<təşkilat> səhifəsinə keç'), []);
  assert.deepEqual(tags('a < b', 'a > b'), []);
});
test('plural branches may repeat a tag', () => {
  assert.deepEqual(tags('{n, plural, one {<b>#</b> file} other {<b>#</b> files}}', '{n, plural, other {<b>#</b> dosya}}'), []);
});
test('a message can have both a variable and a tag problem', () => {
  const { issues } = check('{"v":"<b>{name}</b>"}', '{"v":"{ad}"}');
  assert.deepEqual(issues.map(i => i.code), ['placeholder', 'tag']);
});
