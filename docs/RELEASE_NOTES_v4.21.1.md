## v4.21.1（2026-12-31）

> **本版三件主要的事：对话框里的积分弹层现在能直接切账号（号池自动选号开着也能点）；账号列表秒开，不再卡「正在加载账号…」；号池不再因为一次空回复把账号标成「不可用」。** 另外去掉「启用国内版模型」开关，并修掉 agent-v5 的子代理串帧与超长 prompt 超网关上限。
> 从 4.21.0 升级上来**不需要任何配置操作**，本 fork 仍只服务国内版（CN）与网页登录。

### 一、对话框积分弹层可直接切账号

**之前是什么样。** 输入框右侧「Trae CN · 余额」弹层在号池开启「自动选择」时，账号行渲染成纯文本，只提示「去设置页切换」——想换号就得离开对话。

**现在是什么样。** 每一行都是可点按钮，点击复用设置页同一套顺序（`planAccountSwitch` / `applyAccountSwitch`）：先写 `regions` 关掉 `pool.autoSelect` 并读回校验，再写 `accounts` 绑定目标账号；池的 `enabled`、成员列表与自动签到设置保持不变。写入失败时显示原有错误行且不会继续写绑定；成功后提示池已停止自动挑号，并立即重读余额与积分表。

### 二、账号列表秒开，卡片不再重复拉同一批状态

**之前是什么样。** 凭据存储的删除墓碑（`.trae-auth.deleted.*.json`）锁文件被一个早已退出的进程占着，还残留了 `.lock.takeover-*` 认领文件，每次读账号都要等秒级锁超时，界面长期停在「正在加载账号…」。卡片打开时还会为同一批账号重复请求状态。

**现在是什么样。**

- 孤儿锁与孤儿接管文件会被自愈清理：只清「当前锁记录对应的、超过 60 秒、且 `kill(pid, 0)` 返回 `ESRCH`」的那一份，删前二次确认内容未变；锁等待上限收紧到 600ms。实测真实 `~/.dsh` 下首次 14ms、二次 4ms、三次并发共 5ms。
- 凭据读取加 in-flight 合并（不用墙钟 TTL，外部登录/登出下一次 `await` 立即可见）；卡片打开时批量预填账号状态，绑定账号直接复用已有快照，不再发第二次状态请求；号池成员名与候选账号改用本地名单，签到领取成功后清掉该账号积分缓存。

### 三、号池与通道修复

| 问题 | 修法 |
| --- | --- |
| 一次 `task_completion=false, finish_reason=unknown` 的空回复被记成 `unavailable`，冷却 30 分钟并画成「不可用」 | 与 `model-probe.ts` 对齐记为 `failed`（短冷却 2 分钟）；`healPoolProbe` 同时纠正存量的空回复 `unavailable` 记录并剥掉 `retryAtMs`，刷新即消失 |
| agent-v5 把子代理内部帧混进主回答、`ToolSearch` 与真实工具同轮返回时报 `V5_MIXED_TOOL_CALL` 整轮失败 | 跳过带非空 `parent_agent_run_id` 的帧；同轮两者都在时直接交付真实工具 |
| HTTP 403 + `code=4011` 带 `U002` / `access_rejected` 被当成普通限流反复退避 | 视为当前通道拒绝，返回 `undefined` 继续回退 agent-v3；普通 4011 限流仍按 `soft_rate` 处理 |
| 超长 prompt 在 agent-v3 触发 403 `4011 U002` 并跌回 legacy 报 429 | `user_input` 超过 220 KB 安全预算时 `query` / `user_input` 只放尾部预览，完整 prompt 仍由 `renderVariables` 放进 `variables`；短 prompt 保持官方原始结构不动 |

### 四、去掉「启用国内版模型」开关

「能力」栏第一行的 `row.regionEnableLabel` 开关（连同关闭提示、死样式与三条文案、`toggleRegion` 逻辑）一并移除。模型列表保存时固定写入 `enabled: true`；Host 侧的 `regionEnabled` opt-out 语义保留不动，以免破坏已有配置。输入框积分位置选择器不再因该开关关闭而禁用。

### 五、怎么升级

三条路径跟 4.21.0 一样，没有配置变化：

| 路径 | 做法 |
| --- | --- |
| GitHub Release 附件 | 到 Release 页下载 `dsh-trae-connect-4.21.1.tgz` 附件（每个版本一个），本地安装 |
| Git 仓库安装 | `dsh plugin --profile desktop add github:zhaov2012/dsh-trae-connect` |
| 本机源码树（开发用） | desktop profile 用 `link:` 指向工作副本；改了 `src/` 要重跑 `pnpm run build` 并重启 DSH |

装完记得**重启 DSH Desktop**，新界面才会生效。

### 版权与署名

本 fork 按仓库守则保留上游作者的版权署名，两行归属**逐字照抄 `LICENSE`**，不改写、不意译：

- 上游作者（`LICENSE` 第 4 行）：`Copyright (c) 2026 LaoDing (original dsh-connect-trae)`
- 本 fork（`LICENSE` 第 3 行）：`Copyright (c) 2026 abner (dsh-trae-connect fork)`

`LICENSE`、`package.json` 的 `copyright` 字段与双语 README 的「许可证」一节三处保持一致。**本版无版权归属变化**。

### 测试

本版的门禁实测结果（不是推断）：

| 命令 | 结果 |
| --- | --- |
| `pnpm run typecheck` | exit 0（server 与 client 两份 tsconfig） |
| `pnpm exec vitest run` | **148 个测试文件 / 1962 例全过** |
| `pnpm run verify:privacy` | **17 项全过、无 skip**（图片 OCR 行是 OK 不是 SKIP） |
| 构建 | `.tgz` 里的 `lib/` 由 tagged 源码在临时副本重建；**不在 DSH 运行中的工作区重建 `lib/`**（宿主以 `link:` 挂源码树） |

本版新增/改写的用例：`tests/composer-points.spec.tsx`（池自动选号开启时点其他账号 → 先写 `regions` 关掉 `autoSelect` 再写 `accounts`；`regions` 写入被拒时只写一次并报错）、`tests/pool-incomplete-turn.spec.ts`、`tests/agent-v3.spec.ts`、`tests/auth.spec.ts`。

**Full Changelog**: https://github.com/zhaov2012/dsh-trae-connect/compare/v4.21.0...v4.21.1
