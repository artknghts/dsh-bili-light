// dsh-bili-light: engram 闭馆整理（consolidation）检测
// 背景：dsh-engram 的自动整理（runConsolidateOnce）没有「进行中」标志、不 emit 事件、也不打开始日志，
// 只在结束时往 user.db 的 op_log 写一行 op='consolidation' 的汇总。
// 所以这里用「定时器时刻 + op_log 证据」判：
//   1. engram 的整理定时器在它 apply 时挂上：setTimeout(startupDelayMs) 一次 + setInterval(24h)；
//      进程启动（bootTime）+ startupDelayMs 一定不晚于它真正开跑的时刻，从这里开始盯，宁早几秒不晚。
//   2. 到达预定时刻时，用和 engram 相同的判据看「自上轮整理以来有没有内容变更」（watched ops）；
//      没有 → 它这次会跳过，不报红；有 → 报「整理中」。
//   3. 结束时 engram 会写新的 op='consolidation' 汇总行（seq 比基线大）→ 解除；超时兜底（默认 10 分钟）。
// 只读 engram 的 user.db，不写它任何文件。仅覆盖自动整理；手动 POST /api/engram/consolidate 看不到开始时刻，不覆盖。
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync } from 'node:fs';

const DSH_HOME = process.env.DSH_HOME || 'D:\\.dsh';
export const ENGRAM_PATCH_FILE = DSH_HOME + '\\profiles\\desktop\\cordis.patch.yml';
export const CONSOLIDATION_WATCHED_OPS = ['write', 'write-merge', 'update', 'superseded', 'forget', 'restore', 'decay', 'import', 'governance'];
export const DAY_MS = 86400000;

export function readEngramConfig(file = ENGRAM_PATCH_FILE) {
  const cfg = { enabled: true, startupDelayMs: 600000, dbDir: DSH_HOME + '\\engram' };
  try {
    if (!existsSync(file)) return cfg;
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    let start = -1;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*-\s*id:\s*['"]?dsh-engram['"]?\s*$/.test(lines[i])) { start = i; break; }
    }
    if (start < 0) return cfg;
    const block = [];
    const baseIndent = (lines[start].match(/^\s*/) || [''])[0].length;
    for (let i = start; i < lines.length; i++) {
      if (i > start) {
        const ind = (lines[i].match(/^\s*/) || [''])[0].length;
        if (/^\s*-\s*(id|name):/.test(lines[i]) && ind <= baseIndent) break;
      }
      block.push(lines[i]);
    }
    const text = block.join('\n');
    const db = text.match(/^\s*dbDir:\s*(.+?)\s*$/m);
    if (db) cfg.dbDir = db[1].replace(/^['"]|['"]$/g, '').trim();
    // consolidation 子块：找 consolidation: 行，收集缩进比它深的后续行
    for (let i = 0; i < block.length; i++) {
      const m = block[i].match(/^(\s*)consolidation:\s*$/);
      if (!m) continue;
      const consIndent = m[1].length;
      for (let j = i + 1; j < block.length; j++) {
        const line = block[j];
        if (line.trim() === '') continue;
        const ind = (line.match(/^\s*/) || [''])[0].length;
        if (ind <= consIndent) break;
        const en = line.match(/^\s*enabled:\s*(true|false)\b/);
        if (en) cfg.enabled = en[1] === 'true';
        const d = line.match(/^\s*startupDelayMs:\s*(\d+)\b/);
        if (d) cfg.startupDelayMs = Number(d[1]);
      }
      break;
    }
  } catch {}
  return cfg;
}

// 只读探一次 user.db：最新 'consolidation' 汇总行 seq + 其后有没有 watched ops。
export function probeEngram(dbPath) {
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 800');
    const r = db.prepare("SELECT MAX(seq) AS s FROM op_log WHERE op = 'consolidation'").get();
    const latestSeq = r && r.s != null ? Number(r.s) : undefined;
    let changed;
    if (latestSeq === undefined) changed = true;
    else {
      const rows = db.prepare('SELECT op, COUNT(*) AS n FROM op_log WHERE seq > ? GROUP BY op').all(latestSeq);
      const present = new Set(rows.map((x) => x.op));
      changed = CONSOLIDATION_WATCHED_OPS.some((op) => present.has(op));
    }
    return { ok: true, latestSeq, changed };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    try { if (db) db.close(); } catch {}
  }
}

export function createEngramTracker(opts = {}) {
  const config = opts.config || readEngramConfig();
  const bootTime = opts.bootTime !== undefined ? opts.bootTime : (Date.now() - process.uptime() * 1000);
  const dbPath = opts.dbPath || (config.dbDir + '\\user.db');
  const maxMs = opts.maxMs !== undefined ? opts.maxMs : 10 * 60 * 1000;
  const probe = opts.probe || probeEngram;
  const now0 = opts.now || (() => Date.now());
  const dayMs = opts.dayMs !== undefined ? opts.dayMs : DAY_MS;

  let nextAt = config.enabled ? bootTime + config.startupDelayMs : null;
  const st = {
    enabled: !!config.enabled,
    consolidating: false,
    since: null,
    baselineSeq: null,
    nextAt,
    lastDoneAt: null,
    lastTimeoutAt: null,
    lastCheck: null,
  };

  function tick(now = now0()) {
    if (!config.enabled) { st.consolidating = false; return st; }
    if (!st.consolidating && nextAt !== null && now >= nextAt) {
      // 预定整理时刻：先看这次会不会真干活（与 engram changedSinceLastConsolidation 同判据）
      const p = probe(dbPath);
      st.lastCheck = { at: now, ok: !!p.ok, changed: p.changed, latestSeq: p.latestSeq, error: p.error };
      if (p.ok && p.changed) {
        st.consolidating = true;
        st.since = now;
        st.baselineSeq = p.latestSeq;
      }
      nextAt += dayMs;
      st.nextAt = nextAt;
      return st;
    }
    if (st.consolidating) {
      const p = probe(dbPath);
      st.lastCheck = { at: now, ok: !!p.ok, changed: p.changed, latestSeq: p.latestSeq, error: p.error };
      if (p.ok && p.latestSeq !== undefined && (st.baselineSeq === undefined || p.latestSeq > st.baselineSeq)) {
        st.consolidating = false;
        st.since = null;
        st.baselineSeq = null;
        st.lastDoneAt = now;
      } else if (now - st.since > maxMs) {
        st.consolidating = false;
        st.since = null;
        st.baselineSeq = null;
        st.lastTimeoutAt = now;
      }
    }
    return st;
  }

  return { tick, state: () => st, config };
}
