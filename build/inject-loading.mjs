import { readFile, writeFile } from 'node:fs/promises';
const SRC = '/root/workspace/rack-git/index.html';
const OUT = '/root/workspace/threejs-demos/rack-loading.html';
const MOD = '/root/workspace/threejs-demos/build/rack-loading.js';

let t = await readFile(SRC, 'utf8');
const mod = await readFile(MOD, 'utf8');
if (!mod.includes('上架演示')) throw new Error('模块内容异常');
t = t.replace('</body>', `\n<script>\n${mod}\n</script>\n</body>`);
await writeFile(OUT, t);
console.log(`built ${OUT}  ${(t.length / 1024).toFixed(0)} KB`);
