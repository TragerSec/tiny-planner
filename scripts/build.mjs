import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';

const licenses = await Promise.all(
  ['LICENSE', 'THIRD_PARTY_NOTICES.md'].map((file) => readFile(file, 'utf8')),
);
const notices = licenses.join('\n').replaceAll('*/', '* /');
const { outputFiles } = await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: ['obsidian'],
  platform: 'browser',
  target: 'es2022',
  format: 'cjs',
  outfile: 'main.js',
  write: false,
  banner: { js: '/* Tiny Planner — MIT. Generated from src/main.ts.\n' + notices + '\n*/' },
});
const bytes = Buffer.from(outputFiles[0].contents);
if (process.argv.includes('--verify')) {
  const previous = await readFile('main.js');
  if (!previous.equals(bytes))
    throw new Error('main.js differs from the source build. Run npm run build.');
  console.log('main.js matches a fresh build.');
} else {
  await writeFile('main.js', bytes);
  console.log(`Built main.js (${Math.round(bytes.length / 1024)} KiB).`);
}
