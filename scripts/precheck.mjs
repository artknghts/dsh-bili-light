#!/usr/bin/env node
// dsh-bili-light 方案 A「空档预检」
// 对 billion-context 的 index.db 跑 PRAGMA quick_check；通过就按关闭后的 db/wal size+mtimeMs
// 写 index.db.chk，让下一次 bili-proxy 启动走 integrityModeFor -> cached-ok（不再花 209-273s 重扫）。
// 参考：billion-context 0.1.219 dist/chunks/bili-RHD2IKIY.js 的 readIntegrityCache / writeIntegrityCache。
// 用法：node precheck.mjs [--trigger manual|exit|test] [--db <path>] [--no-chk]
import { DatabaseSync } from 'node:sqlite';
import { statSync, writeFileSync } from 'node:fs';
import { writeState, logLine } from './state.mjs';

const argv = process.argv.slice(2);
function argOf(name, def) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
}
const TRIGGER = argOf('trigger', 'manual');
const NO_CHK = argv.includes('--no-chk');
const DB = argOf('db', 'C:\\Users\\artknights\\.local\\share\\billion-context\\sessions\\index.db');
const CHK = DB + '.chk';
const SCHEMA_VERSION = 12;

function statPart(file) {
  try { const st = statSync(file); return { s: st.size, m: st.mtimeMs }; } catch { return null; }
}

const t0 = Date.now();
logLine('precheck start trigger=' + TRIGGER + ' db=' + DB);
let ok = false;
let detail = '';
let rows = [];
try {
  const db = new DatabaseSync(DB);
  try { db.exec('PRAGMA busy_timeout = 15000'); } catch {}
  rows = db.prepare('PRAGMA quick_check').all();
  const first = rows.length > 0 ? Object.values(rows[0])[0] : undefined;
  ok = rows.length === 1 && String(first).toLowerCase() === 'ok';
  if (!ok) detail = JSON.stringify(rows.slice(0, 5)).slice(0, 400);
  db.close();
} catch (e) {
  detail = String((e && e.message) || e).slice(0, 400);
}

let wrote = false;
let key = null;
if (ok && !NO_CHK) {
  try {
    // 统计必须在 close() 之后取：关闭最后一个连接时 SQLite 会 checkpoint 并删掉 -wal，尺寸/mtime 会变
    const dbStat = statPart(DB);
    const walStat = statPart(DB + '-wal');
    if (dbStat) {
      key = { v: 1, schema: SCHEMA_VERSION, db: dbStat, wal: walStat, ok: true, at: Date.now() };
      writeFileSync(CHK, JSON.stringify(key), 'utf8');
      wrote = true;
    } else detail = 'stat failed';
  } catch (e) { detail = 'write chk failed: ' + String((e && e.message) || e).slice(0, 200); }
}

const result = { at: Date.now(), ms: Date.now() - t0, ok, wrote, trigger: TRIGGER, db: DB, chk: key, detail };
const check = { at: result.at, ms: result.ms, ok, wrote, trigger: TRIGGER, detail, chk: key };
try { writeState({ checking: false, check, lastCheck: check }); } catch {}
logLine('precheck done ' + JSON.stringify({ ok, wrote, ms: result.ms, detail }));
process.stdout.write(JSON.stringify(result) + '\n');
process.exitCode = ok ? 0 : 1;
