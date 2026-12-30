import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../lib/check.js';
import { applySuggestion, ManualEdit, write, writeAll } from '../lib/write.js';

const hard = 'O\'nun "adı" \\ $x\n#';
const change = (format, source, target, path, value, options) => {
  const text = write(source, target, { format, ...options }, path, value);
  return text;
};

test('changes one text and keeps its quotes, comments and neighbours', () => {
  assert.equal(change('js', 'export default { a: "x" }', "export default {\n  a: 'y', // note\n  b: `z`,\n}\n", ['a'], "it's"), "export default {\n  a: 'it\\'s', // note\n  b: `z`,\n}\n");
  assert.equal(change('js', 'export default { a: "x" }', 'export default { a: `y` }', ['a'], '`${b}`'), 'export default { a: `\\`\\${b}\\`` }');
  assert.equal(change('php', "<?php return ['a' => 'x'];", '<?php return ["a" => "y" /* n */];', ['a'], '$5 "x"'), '<?php return ["a" => "\\$5 \\"x\\"" /* n */];');
  assert.equal(change('yaml', 'a: x\n', 'a: y # n\nb: z\n', ['a'], 'iyi gün'), 'a: iyi gün # n\nb: z\n');
  assert.equal(change('yaml', 'a: x\n', "a: 'y'\n", ['a'], "it's: #1"), "a: 'it''s: #1'\n");
  // "no" without quotes would become false.
  assert.equal(change('yaml', 'a: x\n', 'a: y\n', ['a'], 'no'), 'a: "no"\n');
  assert.equal(change('yaml', 'a: x\nb: z\n', 'a: |\n  long\n  text\nb: z\n', ['a'], 'kısa'), 'a: "kısa"\nb: z\n');
});
test('adds a missing text in the order of the source', () => {
  assert.equal(change('js', 'export default { a: "1", b: "2", c: "3" }', "export default {\n  a: 'x',\n  c: 'z',\n}\n", ['b'], 'y'), "export default {\n  a: 'x',\n  b: 'y',\n  c: 'z',\n}\n");
  assert.equal(change('js', 'export default { a: { "b-c": "2" } }', 'export default {}\n', ['a', 'b-c'], 'y'), "export default {\n  a: { 'b-c': 'y' },\n}\n");
  assert.equal(change('php', "<?php return ['a' => ['b' => '1', 'c' => '2']];", "<?php\r\nreturn [\r\n    'a' => [\r\n        'c' => 'z',\r\n    ],\r\n];", ['a', 'b'], 'y'),
    "<?php\r\nreturn [\r\n    'a' => [\r\n        'b' => 'y',\r\n        'c' => 'z',\r\n    ],\r\n];");
  const rails = { sourceLocale:'en', locale:'tr' };
  assert.equal(change('yaml', 'en:\n  a:\n    b: x\n  c: y\n', 'tr:\n  c: z\n', ['a', 'b'], 'x: 1', rails), 'tr:\n  a:\n    b: \'x: 1\'\n  c: z\n');
  assert.equal(change('yaml', 'a: x\n', '{}\n', ['a'], 'y'), "a: 'y'\n");
  assert.equal(change('js', 'export default { a: "1", b: "2" }', "export default {\n  a: 'x' // n\n}\n", ['b'], 'y'), "export default {\n  a: 'x', // n\n  b: 'y',\n}\n");
  assert.equal(change('yaml', 'a: x\nb: y\n', 'a: |\n  x\n', ['b'], 'y'), "b: 'y'\na: |\n  x\n");
});
test('difficult text survives in every format', () => {
  for (const [format, source, targets] of [['js', 'export default { k: "x", z: "x" }', ['export default { k: "a", z: `b` }', 'export default { z: "b" }', "export default { k: 'a' + 'c', z: 'b' }"]],
    ['php', "<?php return ['k' => 'x', 'z' => 'x'];", ["<?php return ['k' => 'a', 'z' => 'b'];", "<?php return ['z' => 'b'];", "<?php return ['k' => <<<EOT\n  a\n  EOT, 'z' => 'b'];"]],
    ['yaml', 'k: x\nz: x\n', ['k: a\nz: b\n', "k: 'a'\nz: b\n", 'z: b\n', 'k: >\n  a\nz: b\n', '{z: b}\n']]]) {
    for (const target of targets) {
      const text = change(format, source, target, ['k'], hard);
      assert.deepEqual(check(text, text.replace('b', 'c'), { format }).issues, [], target);
      assert.equal(write(source, text, { format }, ['k'], hard), text);
    }
  }
});
test('refuses changes that would touch other messages or code', () => {
  for (const [format, target, path, value] of [['js', 'const x = "a"; export default { a: x, b: x }', ['a'], 'c'], ['js', 'export default { a: n => n }', ['a'], 'c'],
    ['yaml', 'a: &x y\nb: *x\n', ['a'], 'c'], ['js', 'export default { a: ["x"] }', ['a', 1], 'c'], ['php', "<?php return ['a' => 'x'];", ['a'], undefined]])
    assert.throws(() => change(format, { js:'export default {}', yaml:'', php:'<?php return [];' }[format], target, path, value), ManualEdit, target);
});
test('works on a parent that the source does not have', () => {
  assert.equal(change('js', 'export default {}', 'export default { a: { b: "x" } }', ['a', 'b'], 'y'), 'export default { a: { b: "y" } }');
});
test('source and target may have different formats', () => {
  const options = { format:'json', targetFormat:'js' }, target = "export default { a: 'Selam {ad}' }";
  const [issue] = check('{"a":"Hi {name}"}', target, options).issues;
  assert.equal(applySuggestion('{"a":"Hi {name}"}', target, options, issue), "export default { a: 'Selam {name}' }");
});
test('writes many texts like one after the other', () => {
  const keys = ['a', 'b', 'c', 'd', 'e', 'f'], values = keys.map(key => [[key], 'Ü "' + key + "'"]);
  const files = {
    json: ['{\n  "a": "1",\n  "b": "1",\n  "c": "1",\n  "d": "1",\n  "e": "1",\n  "f": "1"\n}\n', '{\n  "c": "3",\n  "f": ""\n}\n', '{ "c": "3" }', '{}'],
    xml: ['<resources>\n' + keys.map(key => '    <string name="' + key + '">1</string>\n').join('') + '</resources>\n', '<resources>\n    <string name="c">3</string>\n</resources>\n', '<resources>\r\n    <string name="d">3</string>\r\n    <string name="f"></string>\r\n</resources>\r\n'],
    strings: [keys.map(key => '"' + key + '" = "1";\n').join(''), '"c" = "3";\n', '/* x */\n"d" = "3";\n\n/* y */\n"f" = "";\n'],
    properties: [keys.map(key => key + ' = 1\n').join(''), 'c = 3\n', '# x\nd=3\nf=\n'],
    yaml: [keys.map(key => key + ': One\n').join(''), 'c: Three\n', 'd: "3"\nf: ""\n'],
    php: ["<?php return [\n" + keys.map(key => "    '" + key + "' => '1',\n").join('') + '];\n', "<?php return [\n    'c' => '3'\n];\n", "<?php return ['d' => '3', 'f' => ''];\n"]
  };
  for (const [format, [source, ...targets]] of Object.entries(files)) for (const target of targets) for (const items of [values, [...values].reverse(), [values[0], values[0], values[4], [['x', 'y'], 'New']]]) {
    let one = target;
    const failed = [];
    items.forEach(([path, value], i) => { try { one = write(source, one, { format }, path, value); } catch { failed.push(i); } });
    const all = writeAll(source, target, { format }, items);
    assert.equal(all.text, one, format);
    assert.deepEqual([...all.failed.keys()], failed, format);
  }
});
