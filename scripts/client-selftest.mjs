import { readFileSync } from 'node:fs';
const src = readFileSync('D:/dsh-test/repos/dsh-bili-light/lib/client.js', 'utf8');
let captured = null;
globalThis.window = { __ModuleLoader__: { load: (m) => { captured = m; } } };
new Function(src)();
const fakeReact = {
  useState: (init) => [init, () => {}],
  useEffect: () => {},
  createElement: (type, props, ...kids) => ({ type, props, kids })
};
const exp = captured.factory((n) => (n === 'react' ? fakeReact : {}));
console.log('exports keys:', Object.keys(exp).join(','));
let reg = null;
const ctx = {
  effect: (fn) => fn(),
  slots: { inject: (name, cb) => cb(), register: (meta, comp) => { reg = { meta, comp }; return () => {}; } }
};
exp.apply(ctx);
console.log('slot:', JSON.stringify(reg.meta));
const el = reg.comp({});
console.log('root type:', el.type, 'data-bili-light:', el.props['data-bili-light']);
console.log('title:', String(el.props.title).split('\n')[0]);
console.log('dot bg:', el.kids[0].props.style.background);