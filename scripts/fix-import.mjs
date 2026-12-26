import { readFileSync, writeFileSync } from 'node:fs';
const p = 'D:/dsh-test/repos/dsh-bili-light/scripts/watchdog.mjs';
let t = readFileSync(p, 'utf8');
t = t.replace("import { statSync, } from 'node:fs';", "import { readdirSync } from 'node:fs';");
t = t.replace(/import \{ statSync, [^\n]*\n/, "import { readdirSync } from 'node:fs';\n");
writeFileSync(p, t, 'utf8');
console.log(t.split('\n').slice(4, 8).join(' | '));