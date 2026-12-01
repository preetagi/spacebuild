import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(process.argv[2] || '/Users/harpreetkohli/Downloads/space-mango-100-icons');
const target = join(root, 'apps/fluid-workspace/public/assets/app-icons');
const rows = (await readFile(join(source, 'manifest.csv'), 'utf8')).trim().split(/\r?\n/).slice(1);
const icons = [];
await mkdir(target, { recursive: true });
for (const row of rows) {
  const [filename, id, color, family] = row.split(',');
  if (!/^[a-z0-9-]+$/.test(id) || !/^#[0-9A-Fa-f]{6}$/.test(color) || !['everyday', 'apps'].includes(family)) throw new Error(`Invalid app icon manifest row: ${row}`);
  const svg = await readFile(join(source, basename(filename)), 'utf8');
  if (svg.length > 1_000_000 || !/^<svg\b/.test(svg) || /<(?:script|foreignObject)\b|\son[a-z]+\s*=|(?:href|src)\s*=\s*["']https?:/i.test(svg)) throw new Error(`Unsafe or oversized SVG: ${filename}`);
  // Remove authoring-only title metadata and whitespace; embedded PNG remains byte-for-byte intact.
  const optimized = svg.replace(/<title>[^<]*<\/title>/gi, '').replace(/>\s+</g, '><').trim();
  const out = `${id}.svg`;
  await writeFile(join(target, out), optimized);
  icons.push({ id, color: color.toUpperCase(), family, src: `/assets/app-icons/${out}` });
}
if (icons.length !== 100 || new Set(icons.map((icon) => icon.id)).size !== icons.length) throw new Error(`Expected 100 unique app icons; found ${icons.length}.`);
await writeFile(join(target, 'manifest.json'), JSON.stringify({ version: 1, icons }, null, 2) + '\n');
console.log(`Imported ${icons.length} app icons (${icons.reduce((n, icon) => n + Buffer.byteLength(icon.src), 0)} bytes of generated manifest references).`);
