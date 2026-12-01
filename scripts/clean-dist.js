import { rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(projectRoot, 'dist');
if (!dist.startsWith(`${projectRoot}/`)) throw new Error('Refusing to clean outside the project dist directory.');
rmSync(dist, { recursive: true, force: true });
