import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const result = await build({
  stdin: {
    contents: "import { main } from './review.js'; main();",
    resolveDir: process.cwd(), sourcefile: 'review-entry.js'
  },
  bundle: true, platform: 'node', mainFields: ['module', 'main'], target: 'node20', format: 'cjs', write: false,
  legalComments: 'none', minify: true,
  banner: { js: '// DizeLint. Regenerate with npm run build:review. See LICENSE and THIRD_PARTY.txt.' }
});
if (process.argv.includes('--check')) {
  if (readFileSync('review.cjs','utf8').replace(/\r\n/g, '\n') !== result.outputFiles[0].text) {
    throw new Error('Rebuild review.cjs with npm run build:review');
  }
} else writeFileSync('review.cjs', result.outputFiles[0].text);
