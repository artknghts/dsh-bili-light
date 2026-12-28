// dsh-bili-light: engram 整理检测自测（不依赖真 engram，用临时 sqlite 模拟 op_log）
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readEngramConfig, createEngramTracker, probeEngram } from './engram.mjs';

let failed = 0;
function ok(cond, name) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name);
  if (!cond) failed++;
}

// 1) 配置解析（读当前机器真实 cordis.patch.yml）
const realCfg = readEngramConfig('D:\\.dsh\\profiles\\desktop\\cordis.patch.yml');
console.log('real config:', JSON.stringify(realCfg));
ok(realCfg.enabled === true && realCfg.startupDelayMs === 600000 && /engram/i.test(realCfg.dbDir), 'parse real cordis.patch.yml');

// 2) 真实 user.db 只读探一次
const realProbe = probeEngram('D:\\.dsh\\engram\\user.db');
console.log('real probe:', JSON.stringify(realProbe));
ok(realProbe.ok === true, 'probe real user.db read-only');

// 3) 状态机：临时库
const dir = mkdtempSync(join(tmpdir(), 'bili-light-engram-'));
const dbPath = join(dir, 'user.db');
const db = new DatabaseSync(dbPath);
db.exec("CREATE TABLE op_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, op TEXT NOT NULL, target_id TEXT NOT NULL, detail TEXT)");
db.close();

const cfg = { enabled: true, startupDelayMs: 10000, dbDir: dir };
const boot = 1000000;
const DAY = 1000; // 测试里把 24h 缩成 1s
const tr = createEngramTracker({ config: cfg, bootTime: boot, dbPath, maxMs: 500, dayMs: DAY });

let now = boot + 9999;
ok(tr.tick(now).consolidating === false, 'before scheduled time: not consolidating');
now = boot + 10000;
let s = tr.tick(now);
ok(s.consolidating === true, 'scheduled time + changed ops: consolidating');
// 结束：engram 写 consolidation 汇总行
let w = new DatabaseSync(dbPath);
w.prepare("INSERT INTO op_log (at, op, target_id, detail) VALUES (?, 'consolidation', 'AUX', '{}')").run(now);
w.close();
s = tr.tick(now + 1000);
ok(s.consolidating === false && s.lastDoneAt === now + 1000, 'consolidation row appears: done');
// 下一轮（+DAY）无变更 → 跳过、不报红
s = tr.tick(boot + 10000 + DAY);
ok(s.consolidating === false, 'next run with no changes: skipped (not red)');
// 有变更 → 报红；无汇总行一直不写 → 超时解除
w = new DatabaseSync(dbPath);
w.prepare("INSERT INTO op_log (at, op, target_id, detail) VALUES (?, 'write', 'n1', '{}')").run(boot + 10000 + DAY + 10);
w.close();
s = tr.tick(boot + 10000 + 2 * DAY);
ok(s.consolidating === true, 'next run with write op: consolidating');
s = tr.tick(boot + 10000 + 2 * DAY + 501);
ok(s.consolidating === false && s.lastTimeoutAt != null, 'no audit row: timeout clears');
// 停用配置 → 永不报
const trOff = createEngramTracker({ config: { enabled: false, startupDelayMs: 0, dbDir: dir }, bootTime: 0, dbPath, dayMs: DAY });
ok(trOff.tick(999999).consolidating === false, 'disabled: never consolidating');

rmSync(dir, { recursive: true, force: true });
console.log(failed === 0 ? 'ALL PASS' : ('FAILED ' + failed));
process.exit(failed === 0 ? 0 : 1);
