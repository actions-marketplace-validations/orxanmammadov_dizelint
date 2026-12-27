import { build } from 'esbuild';
import { readFileSync as read, writeFileSync as write } from 'node:fs';

const file = path => read(path, 'utf8').replace(/\r\n/g, '\n');
const licenses = [
  '@formatjs/icu-messageformat-parser', '@formatjs/icu-skeleton-parser',
  'jsonc-parser', 'yaml', '@fontsource-variable/manrope', '@fontsource-variable/jetbrains-mono'
].map(pkg => pkg + '\n' + file('node_modules/' + pkg + (pkg.startsWith('@font') || pkg === 'yaml' ? '/LICENSE' : '/LICENSE.md'))).join('\n\n');
const fonts = ['manrope', 'jetbrains-mono'].map(name => {
  const root = 'node_modules/@fontsource-variable/' + name + '/';
  return file(root + 'index.css').match(/@font-face\s*\{[^}]+\}/g)
    .filter(block => block.includes('-latin-'))
    .map(block => block.replace(/url\(([^)]+)\)/, (_, asset) =>
      'url(data:font/woff2;base64,' + read(root + asset).toString('base64') + ')')).join('\n');
}).join('\n');
const result = await build({
  entryPoints: ['web/app.js'], bundle: true, minify: true, platform: 'browser',
  target: 'es2022', write: false, loader: { '.json': 'text' }, legalComments: 'none',
  plugins: [{
    // The page edits JSON only. Leave the YAML and JavaScript parsers out of it.
    name: 'no-yaml',
    setup(b) {
      b.onLoad({ filter: /[\\/]lib[\\/]yaml\.js$/ }, () => ({ contents: "export function parseYaml() { throw new Error('YAML needs the CLI'); }" }));
      b.onLoad({ filter: /[\\/]lib[\\/]js\.js$/ }, () => ({ contents: "export function parseJs() { throw new Error('JavaScript needs the CLI'); }" }));
    }
  }],
  define: { VERSION: JSON.stringify(JSON.parse(file('package.json')).version) }
});
const html = file('web/page.html')
  .replace('/*STYLE*/', () => fonts + '\n' + file('web/style.css'))
  .replace('/*APP*/', () => result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'))
  .replace('<!--LICENSES-->', () => licenses.replaceAll('&', '&amp;').replaceAll('<', '&lt;'));
write('index.html', html);
write('THIRD_PARTY.txt', licenses);
