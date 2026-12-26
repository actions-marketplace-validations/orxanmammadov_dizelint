import test from 'node:test';
import assert from 'node:assert/strict';
import { check, CatalogError } from '../lib/check.js';
import { parsePhp } from '../lib/php.js';

const plain = node => node.items ? Object.fromEntries([...node.items].map(([k, v]) => [k, plain(v)])) : node.value;
const read = body => plain(parsePhp('<?php ' + body, (at, message) => { throw new Error(message); }));
const compare = (a, b, options) => check('<?php return [\'k\' => ' + a + '];', '<?php return [\'k\' => ' + b + '];', { format: 'php', ...options }).issues;

test('reads arrays, comments and values', () => {
  assert.deepEqual(read("declare(strict_types=1); // x ]\nreturn ['a' => 'x', /* , */ 'b' => array('c' => 1.5, 'd' => true,), # y\n 'e' => null, 'f' => -2];"),
    { a:'x', b:{ c:1.5, d:true }, e:null, f:-2 });
  assert.deepEqual(read("return ['a', 5 => 'b', 'c', '7' => 'd', 'e'];"), { 0:'a', 5:'b', 6:'c', 7:'d', 8:'e' });
  assert.deepEqual(read("return ['a' => 'x', 'a' => 'y'];"), { a:'y' });
});
test('reads PHP strings', () => {
  assert.deepEqual(read(String.raw`return ['a' => 'it\'s \n \\', 'b' => "x\n\"\$\u{131}\x41", 'c' => 'a' . "b" . PHP_EOL . 1];`),
    { a:"it's \\n \\", b:'x\n"$ıA', c:'ab\n1' });
  assert.deepEqual(read("return ['h' => <<<EOT\n    one\n      two\n    EOT, 'n' => <<<'X'\n\\n\nX\n];"), { h:'one\n  two', n:'\\n' });
});
test('code is kept as an opaque expression', () => {
  const body = "return ['a' => env('X', [1, ']']), 'b' => 'n: ' . trans('y'), Foo::BAR => 'z', 'c' => $x ? 'p' : 'q'];";
  assert.deepEqual(read(body), { a:"env('X', [1, ']'])", b:"'n: ' . trans('y')", 'Foo::BAR':'z', c:"$x ? 'p' : 'q'" });
  assert.deepEqual(compare("env('X')", "'text'"), []);
});
test('broken or unsupported files fail with a line number', () => {
  for (const [body, line] of [["\nreturn ['a' => 'x' 'b'];", 2], ["\n\nreturn ['a' => 'x", 3], ['echo 1;', 1], ["\nreturn require 'x.php';", 2], ["return ['a' => ];", 1], ["return ['a' => 1", 1]]) {
    assert.throws(() => check('<?php return [];', '<?php ' + body, { format:'php' }), e => e instanceof CatalogError && e.line === line, body);
  }
  assert.throws(() => check('<?php return [];', '{}', { format:'php' }), CatalogError);
  assert.throws(() => check('<?php return [];', '<?php return ' + '['.repeat(150) + ']'.repeat(150) + ';', { format:'php' }), CatalogError);
});
test('reports PHP lines and keys', () => {
  const [issue] = check("<?php\nreturn [\n'a' => [\n'b.c' => ':name'],\n];", "<?php\n\nreturn [\n'a' => [\n'b.c' => ':ad']];", { format:'php' }).issues;
  assert.deepEqual([issue.pointer, issue.line, issue.sourceLine, issue.suggestion], ['/a/b.c', 5, 4, ':name']);
});
test('Laravel variables ignore case, order, repetition and suffixes', () => {
  for (const [a, b] of [[':name has :count', ':Count adet :NAME'], [':name', ':nameın :name'], ['Enter :attribute', '请输入:attribute。'],
    ['At 10:30, see http://x', 'Saat 10:30, bkz. http://x'], [':a :attribute', ':attributei :a'], ['Not found', 'Not:bulunamadı'],
    ['{1} One day|[2,*] :count days', '{1} Bir gün|[2,*] :count gün']]) assert.deepEqual(compare("'" + a + "'", "'" + b + "'"), [], b);
  const [issue] = compare("'Max :max, :attribute'", "'En fazla :maks :attribute'");
  assert.deepEqual([issue.code, issue.syntax, issue.missing, issue.unexpected], ['placeholder', 'laravel', [':max'], [':maks']]);
  assert.equal(compare("'%s of :total'", "':total'")[0].missing[0], '%s');
});
test('ICU messages in PHP files', () => {
  assert.deepEqual(compare("'{n, plural, one{# a} other{# b}}'", "'{n, plural, other{# c}}'"), []);
  assert.equal(compare("'{n, plural, one{# a} other{# b}}'", "'{n, plural, one{x}}'")[0].code, 'icu');
});
test('colons in JSON are text unless Laravel syntax is chosen', () => {
  const run = syntax => check('{"k":":name"}', '{"k":":ad"}', { syntax }).issues.length;
  assert.deepEqual([run('auto'), run('laravel')], [0, 1]);
});
