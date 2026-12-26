#!/usr/bin/env node
// dsh-bili-light watchdog：宿主进程(DSH)退出后等一小段宽限，
// 只判「DSH 已不在跑 且 bili 代理不在跑」，在空档里跑一次 precheck（方案 A）。
// 由插件宿主在 process.on('exit') 时以 detached 方式拉起，不挂计划任务。
import { spawn, execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { writeState, logLine } from './state.mjs';

const PRECHECK = fileURLToPath(new URL('./precheck.mjs', import.meta.url));
const argv = process.argv.slice(2);
function argOf(name, def) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
}
const PARENT = Number(argOf('parent', '0'));
const GRACE = Number(argOf('grace', '8000'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
function listDir(dir) { try { return readdirSync(dir); } catch { return []; } }

function healthUp() {
  return new Promise((res) => {
    const req = http.get({ host: '127.0.0.1', port: 18787, path: '/__bili/health', timeout: 1500 }, (r) => { r.resume(); res(r.statusCode === 200); });
    req.on('error', () => res(false));
    req.on('timeout', () => { req.destroy(); res(false); });
  });
}

function dshRunning() {
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq DeepSeek Harness.exe', '/NH'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    return /deepseek harness\.exe/i.test(out);
  } catch { return false; }
}

async function main() {
  logLine('watchdog start parent=' + PARENT + ' grace=' + GRACE);
  if (PARENT > 0) {
    let n = 0;
    while (alive(PARENT) && n < 6 * 3600) { await sleep(1000); n++; }
    logLine('watchdog: parent ' + PARENT + ' gone after ' + n + 's');
  }
  await sleep(GRACE);
  if (dshRunning()) { logLine('watchdog skip: DSH still running'); return; }
  if (await healthUp()) { logLine('watchdog skip: bili proxy still up'); return; }
  logLine('watchdog: gap confirmed, running precheck');
  writeState({ checking: true, light: 'yellow', checkStartedAt: Date.now(), checkTrigger: 'exit' });
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [PRECHECK, '--trigger', 'exit'], { stdio: 'ignore', windowsHide: true });
    child.on('exit', (c) => resolve(c));
    child.on('error', (e) => { logLine('watchdog: precheck spawn error ' + e.message); resolve(-1); });
  });
  logLine('watchdog: precheck exit ' + code);
  logLine('watchdog done');
}

main().catch((e) => { logLine('watchdog error ' + ((e && e.stack) || e)); });
