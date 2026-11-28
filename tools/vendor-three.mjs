// Copies the Three.js ES module build into the served folder so the game
// never loads anything from a CDN at runtime.
// Usage (from tools/):  npm install && node vendor-three.mjs
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, 'node_modules', 'three', 'build');
const dst = join(here, '..', 'game', 'vendor', 'three');
mkdirSync(dst, { recursive: true });

// three.module.js imports './three.core.js' (r171+); copy both.
for (const f of ['three.module.js', 'three.core.js']) {
  copyFileSync(join(src, f), join(dst, f));
}
copyFileSync(join(here, 'node_modules', 'three', 'LICENSE'), join(dst, 'LICENSE'));
const version = JSON.parse(readFileSync(join(here, 'node_modules', 'three', 'package.json'), 'utf8')).version;
writeFileSync(join(dst, 'VERSION'), version + '\n');
console.log(`Vendored three@${version} into ${dst}`);
