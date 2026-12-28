// dsh-bili-light —— 红绿灯插件（宿主侧）
// 灯色 = bili 压缩代理(GET http://127.0.0.1:18787/__bili/health) 的健康；黄 = 空档预检正在跑 或 代理忙（>1500ms 才答，bili 自己会判 busy）。
// 绿 = HTTP 200 且 body.ok===true 且 ≤1500ms（对齐 bili 的 probeLiveness 判据）；红 = 不通 / 非 200 / body 非 ok / 超过 30s 没刷新。
// 方案 A：DSH 退出（且确认没有重启计划）后，由 detached watchdog 在空档里跑一次 quick_check 并写 index.db.chk。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { readState, writeState, logLine } from './scripts/state.mjs';
import { createEngramTracker } from './scripts/engram.mjs';

export const name = 'dsh-bili-light';
export const inject = ['webServer'];

const PRECHECK = fileURLToPath(new URL('./scripts/precheck.mjs', import.meta.url));
const WATCHDOG = fileURLToPath(new URL('./scripts/watchdog.mjs', import.meta.url));
const NODE_BIN = existsSync('C:\\Program Files\\nodejs\\node.exe') ? 'C:\\Program Files\\nodejs\\node.exe' : process.execPath;
const CHILD_ENV = Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' });
const HEALTH_PORT = 18787;
const HEALTH_BUSY_MS = 1500; // bili 自己判活用 HEALTH_TIMEOUT_MS=1500：超时=busy，不是 alive

export function apply(ctx) {
  let health = { ok: false, status: 0, ms: 0, at: 0 };
  let checking = null; // { since, trigger }
  let lastStateJson = '';
  const engram = createEngramTracker();

  function snapshot() {
    const st = readState();
    const isChecking = !!checking || !!st.checking;
    const en = engram.state();
    const consolidating = !!en.consolidating;
    const fresh = !!health.at && (Date.now() - health.at) <= 30000;
    const busy = health.ok && health.ms > HEALTH_BUSY_MS;
    // 红 > 黄 > 绿：整理进行中直接红灯（restart 插件等绿灯自动发送时会被挡住）；其次预检黄灯；其次 health 判定
    const light = consolidating ? 'red' : (isChecking ? 'yellow' : (!fresh || !health.ok ? 'red' : (busy ? 'yellow' : 'green')));
    return {
      light,
      busy,
      checking: isChecking,
      consolidating,
      consolidationSince: consolidating ? en.since : null,
      checkStartedAt: checking ? checking.since : st.checkStartedAt || null,
      checkTrigger: checking ? checking.trigger : st.checkTrigger || null,
      check: st.check || st.lastCheck || null,
      health,
      at: Date.now(),
    };
  }

  function persist() {
    const s = snapshot();
    // 每次都写（每 5s 一轮）：state.json 的 updatedAt / health.at 就是给下游（如 dsh-restart）判新鲜度的依据。
    writeState({ light: s.light, checking: s.checking, consolidating: s.consolidating, consolidationSince: s.consolidationSince, check: s.check, health: s.health });
    return s;
  }

  // 每秒盯一次 engram 整理（只在预定时刻/整理中才真的探库），状态变化立刻写盘+记日志
  function engramTick() {
    try {
      const prev = engram.state();
      const was = !!prev.consolidating;
      const prevDone = prev.lastDoneAt;
      const prevTimeout = prev.lastTimeoutAt;
      const st = engram.tick();
      if (was !== st.consolidating) {
        if (st.consolidating) logLine('engram CONSOLIDATING since=' + st.since + ' baselineSeq=' + st.baselineSeq);
        else if (st.lastDoneAt !== prevDone) logLine('engram consolidation done at=' + st.lastDoneAt);
        else if (st.lastTimeoutAt !== prevTimeout) logLine('engram consolidation timeout at=' + st.lastTimeoutAt);
        persist();
      }
    } catch {}
  }

  function probeHealth() {
    const t0 = Date.now();
    return new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port: HEALTH_PORT, path: '/__bili/health', timeout: 8000 }, (r) => {
        let b = '';
        r.setEncoding('utf8');
        r.on('data', (d) => { if (b.length < 4000) b += d; });
        r.on('end', () => {
          let bodyOk = false;
          try { bodyOk = JSON.parse(b).ok === true; } catch {}
          resolve({ ok: r.statusCode === 200 && bodyOk, status: r.statusCode || 0, ms: Date.now() - t0, at: Date.now(), bodyOk, body: b.slice(0, 500) });
        });
      });
      req.on('error', (e) => resolve({ ok: false, status: 0, ms: Date.now() - t0, at: Date.now(), body: String((e && e.message) || e) }));
      req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 0, ms: Date.now() - t0, at: Date.now(), body: 'timeout' }); });
    });
  }

  let tickBusy = false;
  async function tick() {
    if (tickBusy) return;
    tickBusy = true;
    try {
      const h = await probeHealth();
      const wasBusy = health.ok && health.ms > HEALTH_BUSY_MS;
      const nowBusy = h.ok && h.ms > HEALTH_BUSY_MS;
      const changed = h.ok !== health.ok || wasBusy !== nowBusy;
      health = h;
      const s = persist();
      if (changed) logLine('health ' + (h.ok ? (nowBusy ? 'BUSY' : 'OK') : 'DOWN') + ' status=' + h.status + ' ms=' + h.ms + ' bodyOk=' + h.bodyOk + ' light=' + s.light);
    } catch {}
    tickBusy = false;
  }

  function runPrecheck(trigger) {
    if (checking) return checking;
    checking = { since: Date.now(), trigger };
    logLine('host: precheck start trigger=' + trigger);
    writeState({ checking: true, checkStartedAt: checking.since, checkTrigger: trigger, check: readState().check || null });
    const child = spawn(NODE_BIN, [PRECHECK, '--trigger', trigger], { stdio: 'ignore', windowsHide: true, env: CHILD_ENV });
    const done = (code) => {
      logLine('host: precheck exit ' + code);
      checking = null;
      lastStateJson = '';
      persist();
    };
    child.on('exit', done);
    child.on('error', (e) => { logLine('host: precheck spawn error ' + ((e && e.message) || e)); done(-1); });
    persist();
    return checking;
  }

  ctx.effect(() => {
    tick();
    const t1 = setInterval(tick, 5000);
    const t2 = setInterval(() => { try { persist(); } catch {} }, 5000);
    const t3 = setInterval(engramTick, 1000);
    return () => { clearInterval(t1); clearInterval(t2); clearInterval(t3); };
  }, 'bili-light: health poll');

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/bili-light',
    handler: async (req, res) => {
      try {
        const url = String(req.url || '');
        const path = url.split('?')[0];
        const json = (code, obj) => {
          res.statusCode = code;
          res.setHeader('content-type', 'application/json; charset=utf-8');
          res.setHeader('cache-control', 'no-store');
          res.end(JSON.stringify(obj));
          return true;
        };
        if (path === '/bili-light' || path === '/bili-light/state') {
          if (!health.at) await tick();
          return json(200, snapshot());
        }
        if (path === '/bili-light/check') {
          if ((req.method || 'GET') !== 'POST') return json(405, { ok: false, error: 'POST only' });
          runPrecheck('manual');
          return json(200, Object.assign({ started: true }, snapshot()));
        }
        return json(404, { ok: false, error: 'not found' });
      } catch (e) {
        try { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String((e && e.message) || e) })); } catch {}
        return true;
      }
    },
  }), 'bili-light: routes');

  // 退出时拉起 watchdog（detached，不挂计划任务）
  ctx.effect(() => {
    const onExit = () => {
      try {
        const child = spawn(NODE_BIN, [WATCHDOG, '--parent', String(process.pid), '--grace', '8000'], { detached: true, stdio: 'ignore', windowsHide: true, env: CHILD_ENV });
        child.unref();
      } catch {}
    };
    process.on('exit', onExit);
    return () => { try { process.removeListener('exit', onExit); } catch {} };
  }, 'bili-light: exit watchdog');
}
