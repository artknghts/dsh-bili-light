// dsh-bili-light 自测：用假 ctx 跑一遍 host apply，打一次 /bili-light/state
import { apply } from '../index.js';
import { readState } from './state.mjs';

let route = null;
const ctx = {
  effect: (fn) => { try { const d = fn(); return d; } catch (e) { console.log('effect err', e && e.message); } },
  webServer: { register: (r) => { route = r; return () => {}; } }
};
apply(ctx);
await new Promise((r) => setTimeout(r, 1800));
const res = { statusCode: 0, _h: {}, setHeader(k, v) { this._h[k] = v; }, end(s) { console.log('RES', this.statusCode, s.slice(0, 400)); } };
await route.handler({ url: '/bili-light/state', method: 'GET' }, res);
console.log('state-file', JSON.stringify(readState()).slice(0, 300));
process.exit(0);
