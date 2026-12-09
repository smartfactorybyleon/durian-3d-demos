// 把滚筒线联动模块注入货架副本
import { readFile, writeFile } from 'node:fs/promises';

const SRC = '/root/workspace/rack-git/index.html';     // 原始（只读，绝不修改）
const OUT = '/root/workspace/threejs-demos/rack-conveyor.html';
const MOD = '/root/workspace/threejs-demos/build/conveyor-link.js';

let t = await readFile(SRC, 'utf8');

// 补丁 1
const old1 = `function detachPlacement(id){
  const p = state.placements.get(id);
  if (!p) return;
  const key = cellKey(p.layer, p.col);
  state.cells.delete(key);
  state.placements.delete(id);
  if (p.group){
    scene.remove(p.group);`;
const new1 = `function detachPlacement(id, opts){
  const p = state.placements.get(id);
  if (!p) return;
  const key = cellKey(p.layer, p.col);
  state.cells.delete(key);
  state.placements.delete(id);
  /* 与滚筒线联动：真正"取出"（take）时把榴莲交给下游装箱动画，不直接销毁 */
  const handed = !!(p.group && opts && opts.take &&
                    typeof window.__handoffDurian === 'function' &&
                    window.__handoffDurian(id, p));
  if (p.group && !handed){
    scene.remove(p.group);`;
if (!t.includes(old1)) throw new Error('补丁1 未匹配');
t = t.replace(old1, new1);

// 补丁 2
const old2 = `  detachPlacement(id);
  state.used.add(id);`;
const new2 = `  detachPlacement(id, opts);
  state.used.add(id);`;
if (!t.includes(old2)) throw new Error('补丁2 未匹配');
t = t.replace(old2, new2);

// 注入模块
const mod = await readFile(MOD, 'utf8');
if (!mod.includes('__handoffDurian')) throw new Error('模块内容异常');
t = t.replace('</body>', `\n<script>\n${mod}\n</script>\n</body>`);

await writeFile(OUT, t);
console.log(`injected -> ${OUT}  ${(t.length / 1024).toFixed(0)} KB`);
