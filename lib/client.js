// dsh-bili-light 浏览器半边（client plugin bundle）
// 在输入框右下工具栏（conversation.input.right，麦克风 order 30 之后 order 31）放一颗小圆点：
//   绿 = bili 压缩代理 /__bili/health 200；黄 = 空档预检在跑；红 = 代理不通 / 未知
// 点击 = POST /bili-light/check，黄灯并立刻跑一次预检（约 40-200 秒）。
window.__ModuleLoader__.load({
  id: 'dsh-bili-light',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');
    var h = React.createElement;
    var API = '/bili-light';
    var COLORS = { green: 'rgb(34,197,94)', yellow: 'rgb(245,158,11)', red: 'rgb(239,68,68)', unknown: 'rgb(156,163,175)' };
    var LABELS = { green: '绿灯（压缩代理健康）', yellow: '黄灯（空档预检进行中 / 代理忙）', red: '红灯（压缩代理不通或过期）', unknown: '灰灯（状态未知）' };
    function pad2(n) { return n < 10 ? '0' + n : '' + n; }
    function fmtTime(ts) {
      try { var d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); } catch (e) { return ''; }
    }

    function TrafficLight() {
      var snapState = React.useState(null);
      var snap = snapState[0];
      var setSnap = snapState[1];
      var busyState = React.useState(false);
      var busy = busyState[0];
      var setBusy = busyState[1];

      React.useEffect(function () {
        var alive = true;
        function load() {
          return fetch(API + '/state', { cache: 'no-store' }).then(function (r) {
            if (!r.ok) return null;
            return r.json();
          }).then(function (j) {
            if (alive) { if (j && j.light) setSnap(j); else setSnap(null); }
          }).catch(function () { if (alive) setSnap(null); });
        }
        load();
        var t = setInterval(load, 4000);
        return function () { alive = false; clearInterval(t); };
      }, []);

      var stale = snap && snap.at ? (Date.now() - snap.at > 15000) : true;
      var light = (!snap || stale) ? 'unknown' : (snap.light || 'unknown');
      var color = COLORS[light] || COLORS.unknown;
      var check = snap && snap.check ? snap.check : null;
      var consolidating = !!(snap && snap.consolidating);
      var tip = consolidating ? '红灯：dsh-engram 闭馆整理进行中（结束后自动恢复）' : ('bili 压缩代理：' + (LABELS[light] || light));
      if (snap && snap.busy) tip += '\n代理忙：健康探测 >1.5 秒（bili 自己会见 BUSY）';
      if (stale && snap) tip += '\n数据已过期（超过 15 秒没刷新）';
      if (check) {
        tip += '\n最近预检 ' + fmtTime(check.at) + ' ' + (check.ok ? 'ok' : '失败') + ' · ' + Math.round((check.ms || 0) / 1000) + 's';
        if (check.trigger) tip += ' · ' + check.trigger;
        if (check.detail) tip += '\n' + String(check.detail).slice(0, 120);
      } else {
        tip += '\n还没有预检记录';
      }
      tip += '\n点击：立刻跑一次空档预检（期间黄灯）';

      function onClick(e) {
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();
        if (busy) return;
        setBusy(true);
        fetch(API + '/check', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (j) {
          if (j && j.light) setSnap(j);
        }).catch(function () {}).then(function () {
          setTimeout(function () { setBusy(false); }, 1200);
        });
      }

      return h('button', {
        type: 'button',
        title: tip,
        onClick: onClick,
        'aria-label': 'bili 压缩代理 ' + light + (consolidating ? '（engram 整理中）' : ''),
        'data-bili-light': light,
        'data-engram-consolidating': consolidating ? '1' : '0',
        style: {
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          width: '28px', height: '28px', padding: '0', margin: '0 2px',
          border: 'none', background: 'transparent', cursor: 'pointer', flex: '0 0 auto'
        }
      }, h('span', {
        style: {
          display: 'block', width: '10px', height: '10px', borderRadius: '50%',
          background: color, boxShadow: '0 0 6px ' + color,
          opacity: busy ? 0.5 : 1, transition: 'background .2s'
        }
      }));
    }

    function apply(ctx) {
      try {
        ctx.effect(function () {
          ctx.slots.inject('conversation.input.right', function () {
            return ctx.slots.register({
              name: 'conversation.input.right',
              id: 'dsh-bili-light-dot',
              order: 31
            }, TrafficLight);
          });
          return function () {};
        }, 'dsh-bili-light: traffic light');
      } catch (e) {
        console.warn('[dsh-bili-light] register skipped:', e && e.message ? e.message : e);
      }
    }

    module.exports = { apply: apply, inject: ['slots'], TrafficLight: TrafficLight };
    return module.exports;
  }
});
