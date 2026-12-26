import { readFileSync, writeFileSync } from 'node:fs';
const p = 'D:/dsh-test/repos/dsh-bili-light/index.js';
let t = readFileSync(p, 'utf8');
const before = t;
t = t.replace('timeout: 1500 }', 'timeout: 8000 }');
t = t.replace('  async function tick() {\n    try {', '  let tickBusy = false;\n  async function tick() {\n    if (tickBusy) return;\n    tickBusy = true;\n    try {');
t = t.replace('    } catch {}\n  }\n\n  function runPrecheck', '    } catch {}\n    tickBusy = false;\n  }\n\n  function runPrecheck');
t = t.replace("logLine('health ' + (h.ok ? 'OK' : 'DOWN') + ' status=' + h.status + ' ms=' + h.ms + ' light=' + s.light)", "logLine('health ' + (h.ok ? 'OK' : 'DOWN') + ' status=' + h.status + ' ms=' + h.ms + ' light=' + s.light)");
if (t === before) { console.log('NO CHANGE'); } else { writeFileSync(p, t, 'utf8'); console.log('patched'); }
console.log('has8000', t.includes('timeout: 8000'), 'hasGuard', t.includes('tickBusy = false'));