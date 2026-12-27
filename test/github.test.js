import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check } from '../lib/check.js';
import { describeProblems, GitHubError, linkTo, openRepository, parseRepository } from '../lib/github.js';

const answer = (body, { status = 200, headers = {} } = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
function server(routes) {
  const asked = [];
  const get = async url => {
    asked.push(url);
    const route = routes[url];
    return typeof route === 'function' ? route() : route?.clone() ?? answer({}, { status:404 });
  };
  return { get, asked };
}
const api = 'https://api.github.com/repos/o/r', about = answer({ name:'r', owner:{ login:'o' }, default_branch:'main' });
const blob = (path, extra) => ({ path, type:'blob', mode:'100644', size:5, ...extra });

test('understands addresses of repositories', () => {
  for (const text of ['o/r', ' https://github.com/o/r ', 'github.com/o/r/', 'http://www.github.com/o/r.git', 'git@github.com:o/r.git', 'https://github.com/o/r?tab=readme#top'])
    assert.deepEqual(parseRepository(text), { owner:'o', name:'r', parts:[] }, text);
  assert.deepEqual(parseRepository('https://github.com/o/r.js/tree/main/a%20b/c').parts, ['main', 'a b', 'c']);
  assert.deepEqual(parseRepository('github.com/o/r/blob/main/l/en.json').parts, ['main', 'l']);
  for (const text of ['', 'o', 'o/..', 'https://example.com/o/r', 'https://github.com.evil.test/o/r', 'o/r/../../x', '-o/r', 'o/r/tree/%E0']) assert.equal(parseRepository(text), null, text);
});
test('lists files and downloads them when needed', async () => {
  const { get, asked } = server({ [api]:about, [api + '/git/trees/main?recursive=1']:answer({ tree:[blob('l/en.json'), blob('l/#1 ü.json'), blob('link', { mode:'120000' }), { path:'l', type:'tree' }] }),
    'https://raw.githubusercontent.com/o/r/main/l/%231%20%C3%BC.json':answer('{"a":1}') });
  const repository = await openRepository(parseRepository('o/r'), get);
  assert.deepEqual([...repository.files.keys()], ['l/en.json', 'l/#1 ü.json']);
  assert.equal(asked.length, 2);
  assert.equal(new TextDecoder().decode(await repository.files.get('l/#1 ü.json').arrayBuffer()), '{"a":1}');
});
test('finds a folder even if the branch name has a slash', async () => {
  const { get } = server({ [api]:about, [api + '/git/trees/fix%2Fmenu%3Alocales?recursive=1']:answer({ tree:[blob('en.json')] }) });
  const { branch, folder, files } = await openRepository(parseRepository('github.com/o/r/tree/fix/menu/locales'), get);
  assert.deepEqual([branch, folder, [...files.keys()]], ['fix/menu', 'locales', ['locales/en.json']]);
});
test('explains what went wrong', async () => {
  const fails = async (routes, code) => assert.rejects(openRepository(parseRepository('o/r'), server(routes).get), error => error instanceof GitHubError && error.code === code);
  await fails({}, 'missing');
  await fails({ [api]:() => { throw new TypeError('offline'); } }, 'network');
  await fails({ [api]:answer({}, { status:403, headers:{ 'x-ratelimit-remaining':'0', 'x-ratelimit-reset':'1' } }) }, 'limit');
  await fails({ [api]:about, [api + '/git/trees/main?recursive=1']:answer({ tree:[], truncated:true }) }, 'large');
  // One lost connection is not the end.
  let first = true;
  const { get } = server({ [api]:() => { if (first) { first = false; throw new TypeError(); } return about.clone(); }, [api + '/git/trees/main?recursive=1']:answer({ tree:[] }) });
  assert.equal((await openRepository(parseRepository('o/r'), get)).name, 'r');
});
test('describes broken translations with links', () => {
  const repository = { owner:'o', name:'r', branch:'fix/a' };
  const { issues } = check('{"a":"{n}","b":"x","c":"y"}', '{\n"a":"{`m`} {m}",\n"b":""}');
  const entry = { path:'l/a [1]/tr.json', sourcePath:'l/en.json', locale:'tr', issues };
  const { count, text } = describeProblems(repository, [entry]);
  assert.equal(count, 2);
  assert.match(text, /### tr\n\n- \[a \\\[1\\\]\/tr\.json:2\]\(https:\/\/github\.com\/o\/r\/blob\/fix\/a\/l\/a%20%5B1%5D\/tr\.json\?plain=1#L2\) `` a ``: expected `` \{n\} ``/);
  assert.match(text, /`` b ``: empty translation/);
  assert.doesNotMatch(text, /`` c ``/);
  assert.match(describeProblems(repository, [entry], { limit:1 }).text, /…and 1 more\./);
  assert.equal(describeProblems(repository, []).count, 0);
  // A repeated key of the source is one problem for all languages.
  const own = check('{"a":"x","a":"y"}', '{"a":"z"}').issues;
  assert.equal(describeProblems(repository, [{ ...entry, issues:own }, { ...entry, path:'l/az.json', locale:'az', issues:own }]).count, 1);
  assert.equal(linkTo(repository), 'https://github.com/o/r');
});
test('the page may contact GitHub only', () => {
  const [, allowed] = readFileSync(new URL('../index.html', import.meta.url), 'utf8').match(/connect-src ([^;"]*)/);
  assert.equal(allowed, 'https://api.github.com https://raw.githubusercontent.com');
});
