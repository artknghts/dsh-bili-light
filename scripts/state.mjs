// dsh-bili-light: shared state file helpers (host / watchdog / precheck all read+write the same JSON)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

export const STATE_DIR = 'D:\\.dsh\\bili-light';
export const STATE_FILE = STATE_DIR + '\\state.json';
export const LOG_FILE = STATE_DIR + '\\light.log';

export function readState() {
  try {
    if (!existsSync(STATE_FILE)) return {};
    const j = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch { return {}; }
}

export function writeState(patch) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    const cur = readState();
    const next = Object.assign({}, cur, patch, { updatedAt: Date.now() });
    writeFileSync(STATE_FILE, JSON.stringify(next, null, 2), 'utf8');
    return next;
  } catch { return null; }
}

export function logLine(msg) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    const line = new Date().toISOString() + ' ' + msg + '\n';
    writeFileSync(LOG_FILE, line, { flag: 'a', encoding: 'utf8' });
  } catch {}
}
