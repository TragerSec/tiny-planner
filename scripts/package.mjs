import './validate-release.mjs';
import { readFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
const names = ['main.js', 'manifest.json', 'styles.css'];
const files = await Promise.all(names.map(async (name) => [name, await readFile(name)]));
const destination = resolve('dist', manifest.id);
await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
for (const [name, bytes] of files) await writeFile(resolve(destination, name), bytes);
console.log(`Packaged Tiny Planner ${manifest.version}: dist/${manifest.id}/`);
