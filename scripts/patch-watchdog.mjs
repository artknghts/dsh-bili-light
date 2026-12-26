import { readFileSync, writeFileSync } from 'node:fs';
const p = 'D:/dsh-test/repos/dsh-bili-light/scripts/watchdog.mjs';
let t = readFileSync(p, 'utf8');
const a = t.indexOf('function listDir');
const b = t.indexOf('function healthUp');
if (a < 0 || b < 0) { console.log('anchor missing'); process.exit(1); }
const helper = ['function listDir(dir) { try { return readdirSync(dir); } catch { return []; } }', '', ''].join('\n');
t = t.slice(0, a) + helper + t.slice(b);
t = t.replace("  const why = restartReason();\n  if (why) { logLine('watchdog skip: restart planned -> ' + why); return; }\n", '');
t = t.replace(/readdirSync, readFileSync /, '');
t = t.replace("import { statSync, readdirSync, readFileSync } from 'node:fs';", "import { readdirSync } from 'node:fs';");
t = t.replace('// 确认「这次退出不是一次计划中的重启」后，在空档里跑一次 precheck（方案 A）。', '// 只判「DSH 已不在跑 且 bili 代理不在跑」，在空档里跑一次 precheck（方案 A）。');
t = t.replace('// 返回非空字符串 = 发现「有重启计划/正在进行」，本次不抢跑', '');
writeFileSync(p, t, 'utf8');
console.log('patched watchdog; hasRestartReason', t.includes('restartReason'), 'len', t.length);