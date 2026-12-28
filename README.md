# dsh-bili-light

DSH 插件：输入框右下工具栏（麦克风旁）的一颗红绿灯 + 空档预检。灯也会为 dsh-engram 的闭馆整理（consolidation）报红：整理进行中 → 红灯，整理结束自动恢复。

## 本次修改对应的插件：dsh-engram

- 被观测的插件：**dsh-engram**（包名 `@kenz1117/dsh-engram`，记忆宫殿/闭馆整理插件）的**自动闭馆整理（consolidation）**。
- 读的是它自己的数据文件 `D:\.dsh\engram\user.db` 的 `op_log` 表（只读，不写）：用给它配的定时器（`cordis.patch.yml` 里 `consolidation.enabled` / `startupDelayMs`）推算整理时刻，按它的变更判据（上一行 `op='consolidation'` 之后有没有 watched ops）判断这次会不会真跑，看到它收尾写出的新 `op='consolidation'` 汇总行即解除红灯。
- 只覆盖它的**自动整理**；dsh-engram 面板/接口手动触发的 `POST /api/engram/consolidate` 没有「开始」信号，不在本插件检测范围。
- 红绿灯本身仍以 billion-context（bili）代理的 health 为主线；dsh-engram 只是本次新增的第二个红灯来源，见下文 state.json 字段 `consolidating`。

## 依赖声明

**本插件是 billion-context（bili）压缩代理的附属件**，只读它的本地 HTTP 端点，不修改 bili 任何文件：

- `GET http://127.0.0.1:18787/__bili/health` —— 灯色依据（200 且 `body.ok===true`；≤1500ms 绿，1500ms–8s 黄（忙），超时/不通 红）
- `GET http://127.0.0.1:18787/__bili/state` —— 点击灯（`POST /bili-light/check`）时读取 `index.db` 的 size+mtimeMs 作为 `.chk` 比对键

bili 不在（端口不通）时灯为红/灰，预检跳过，无其它副作用。

## 为什么是「基于 bili」而不是「查 DSH 自己的压缩状态」

DSH 自己的 compaction 只有 `ctx.compaction.{compactIfNeeded,compactNow,compactRegion}` 和 `compaction/start|summary|end` 事件，没有「就绪/进行中」查询接口；而 bili 的压缩做在 HTTP 代理层，DSH 全程看不见（session 日志里没有对应 compaction 事件）。所以「压缩是否就绪」只能问 bili 自己，见 `docs`：本仓库不依赖别的东西。

## 组成

- `index.js` —— 宿主半边：每 5s 探 health（timeout 8000），维护 `D:\.dsh\bili-light\state.json` 与 `light.log`，注册 `GET /bili-light/state`、`POST /bili-light/check`
- `lib/client.js` —— 浏览器半边：`conversation.input.right`（order 31）上的圆点；每 4s 取 `/bili-light/state`
- `scripts/precheck.mjs` —— 对 `index.db` 跑 `PRAGMA quick_check` 并写 `index.db.chk`
- `scripts/watchdog.mjs` —— DSH 退出后 detached 跑一次 precheck（`--parent <pid> --grace 8000`）
- `scripts/engram.mjs` —— 只读 `dsh-engram` 的 `user.db`，跟随它的自动整理定时器（启动后 `startupDelayMs` 一次，之后每 24 小时）判断是否处于整理：到达预定时刻时用与 engram 相同的 `op_log` 判据看有没有内容变更（有变更才会真跑），整理收尾会写一行 `op='consolidation'` 的汇总，看到新汇总行就解除；默认 10 分钟超时兜底。**只认自动整理**，手动 `POST /api/engram/consolidate` 看不到开始时刻，不覆盖。
- `scripts/state.mjs`、`scripts/selftest.mjs`、`scripts/client-selftest.mjs`

## 红线

- 不写 bili 的配置文件，不改 `billion-context.json`
- 预检只读 `index.db`（`node:sqlite` readOnly），写 `.chk` 仅在 `ok:true` 时
## 已知现象：多会话同时运行可能出现「假红」

DSH 同时跑多个会话时，多个请求并发占用 bili 代理，health 探测可能超过 1500ms → 灯变红。这是**假红**：只影响红灯的准确性，**不影响绿灯判定**——绿灯仍只在 200 且 `body.ok===true` 时才亮，不会假绿。下游判「可以发接续 / 可以重启」以 `light === "green"` 为准，别把红灯当成「bili 一定不可用」。

## 给别的插件用：state.json

`D:\.dsh\bili-light\state.json`（host 每 5s 探一次 health 后**每次都写**，所以 `updatedAt` / `health.at` 可当新鲜度用）：

| 字段 | 含义 |
| --- | --- |
| `light` | `green` / `yellow`（预检在跑，或代理忙 >1500ms）/ `red`（不通 / 非 200 / body.ok 非 true / 超 30s 没探测 / **engram 整理中**） |
| `checking` | 空档预检是否在跑（true 时别重启 / 别发接续） |
| `consolidating` | `dsh-engram` 自动闭馆整理是否在进行中（true 时 `light` 必为 `red`；结束自动恢复） |
| `consolidationSince` | 本次整理开始时刻（ms）；不整理时为 `null` |
| `health.ok` | HTTP 200 且 `body.ok===true` |
| `health.ms` `health.at` `health.status` `health.bodyOk` | 探测耗时 / 时刻 / 状态码 / body 判定 |
| `check` / `lastCheck` | `{at, ms, ok, wrote, trigger, detail, chk}` 最近一次 precheck 结果 |
| `updatedAt` | 最近一次写入时间（每 5s 刷新） |

下游判「可以发接续 / 可以重启」的最小条件：`light === "green" && checking === false && Date.now() - updatedAt < 20000`。

优先级：整理中（红）> 预检中（黄）> 代理 health 判定。所以 `dsh-restart` 等绿灯自动发送时，整理期间会被红灯挡住。

（HTTP 路由 `GET /bili-light/state` 需要 DSH 的 bearer 鉴权，其它本地进程直接读 state.json 更省事。）
