## v4.21.0（2026-12-30）

> **本版四件事：CN 主对话迁到官方加密的 `agent-v5/generate`；账号池「自动选择」改成每天选一次剩余积分最多的账号；账号测试用当下选的模型、没免费模型时自动退到最低倍率并明说会花积分；幽灵行只移出名单不再误删账号、过期的 4011 限流记录不再挂在行上。**
> 从 4.20.3 升级上来**不需要任何配置操作**。合并了上游 4.20.0–4.20.6 的修复，本 fork 仍只服务国内版（CN）与网页登录。

### 一、CN 主对话优先走 `agent-v5/generate`

Trae CN 3.4.44 的官方主对话已迁到加密的 `POST /api/agent/v5/generate`。现在国内版主对话**优先走 v5**，端点不存在或模型不在该 agent 提供时回退 `agent-v3` / legacy；号池探测与 failover 同步使用新通道。

随之并入的修正：

| 问题 | 修法 |
| --- | --- |
| v5 工具续轮被拒 `5100013 context scope does not match the request` | `ToolSearch` / `DeferExecuteTool` 续轮使用服务端 `history` 事件返回的 `conversation_id` 与 `agent_run_id` |
| 请求头里 `X-Ide-Token` / `x-ide-token` 重复成两个 token | 请求头从零构建 |
| 未声明工具或参数不完整的工具调用被当成正常调用 | 严格丢弃；`network_error` / `length` 不再升级成 `tool_calls` |
| 取消后上游 reader 仍在跑、4026 重发带着旧上下文 | 取消即中止上游 reader 与续轮请求；4026 重发前清空旧 context / history / usage |
| agent-v3 只吐工具调用标记 | 静默重试一轮（issue #118）；peek 阶段空响应重试一次（issue #165），已输出的流不重放 |
| `4011 access_rejected [U002]` 被误判为凭据被拒并永久拉黑 | 统一按可恢复限流 `rate-limited` 落盘；历史误落的 `credential-rejected` 读取时由 `healPoolProbe` 自动纠正 |

此外并入：CN 4.20.1 的 agent 图片上传（`image_id` 走 `create_agent_task` / `agent-v5/generate`）、`available_tool_list` 补足 16 项、UID 融合账号归一化（`uidFusionInfo`）与 v2 墓碑迁移（新登录替换旧副本）、DSML / 空响应静默重试、`metadata` / `timing_cost` / cache usage 字段转发，以及 DSH 0.4.0-rc.1 的 peer 范围（`<0.5.0-0`）与 pi-ai 1.12.0 类型对齐。

### 二、账号池「自动选择」：每天选一次剩余积分最多的账号，当天固定

**之前是什么样。** 每次请求都现跑 `pickAccount`（快过期优先、再比余额），同一批账号余额差零点几分就会日内来回换人计费。

**现在是什么样。** 每天（UTC+8 日界，`poolDayKeyOf`）在可用候选里选 `credits.total`（可花的 General 桶）最大的那个并落盘到池存储的 `daily` 字段；当天只要它仍在名单里且未被排除，就**一直用它**——哪怕别的账号现在分更高。跨天、被排除（冷却/失效/套餐门）或不再是成员时才重选。失败换号（failover）只对本次请求临时换号，不改写当天选号。冷缓存只在需要重选时补齐余额读数（并发读，15s 总上限），不给每个请求加余额查询往返。在卡片顶部手动选号仍会关掉「自动选择」，不受每日规则影响。旧池存储文件原样可读（`version` 仍为 1，`daily` 为可选字段）。

### 三、账号测试：用当下选的模型；没免费模型时退到最低倍率并明说花积分

**之前是什么样。** 卡片上「账号测试模型」下拉改了还没保存时，测试按钮读的还是**存好的**偏好；批量测试甚至在 `src/web-status.ts` 里把 `targetModelId ?? ''` 原样传给 runner，没解析过的自动模式拿到空串。目录里没有 0 倍率模型时，「自动」直接被禁用，并提示没有免费模型。

**现在是什么样。**

- 单条与批量测试请求都带 `modelId` 查询参数（`withTraePoolModel`）；路由先取显式参数、再回落到偏好，并统一用 `resolveTargetModel` 对照面板目录校验。Host 的 `testOne` / `test` 收到的都是解析后的真实模型 id。
- 目录里找不到免费模型时，`resolveTargetModel` 回退到 `creditMultiplier` 最低的模型并返回来源 `lowest-cost`；只有目录本身为空才是 `none`。自动测试是显式动作，回退会花积分，所以卡片会显示「目录中暂无免费模型，自动测试将使用 `<模型>`（会消耗积分）」，下拉项文案改为「自动（优先免费模型）」。

### 四、幽灵行只移出名单，不删账号

**之前是什么样。** 账号池里的幽灵行（池名单成员但本地凭据早已不存在的行）确认按钮走的是 `deleteAccount`，会调用 `/delete` 并尝试登出账号——可那份凭据本就不存在。

**现在是什么样。** 幽灵行确认只把该 id 从 `regions.<panel>.pool.memberAccountIds` 扣掉（读回校验），**不调用 `/delete`、不登出、不删任何凭据**；确认气泡文案改成「移出名单」的说法。同一处还把 UID 融合前的旧别名从幽灵行渲染里滤掉（以 Host 投影的 `memberAccountIds` 为准）。

### 五、过期的 4011 限流记录不再挂在行上

`traeWebPool` 投影每一行时先用 `healPoolProbe` 纠正历史记录，再把「冷却已过的瞬时失败」整条隐藏，避免继续显示「被限流」和旧错误体；`ProbeResult` 另外抑制含 `4011` / `access_rejected` 的原始 detail，只留状态标签，完整记录仍在存储里。

### 六、其他并入的能力

- **账号行积分可查看积分包明细**（上游 PR #140）：点击账号池成员行里的通用积分数字打开积分包明细，按通用 / 工作 / 其他分组，组内按到期时间从近到远排列并显示剩余与总额；复用同一次余额读数，不额外请求。
- **缓存用量回填（默认关闭）**：Trae 的 SSE `token_usage` 有时把 `cache_read_input_tokens` 报成 0，而同一次请求的计费记录仍保留真实的 `cache_read_token`。在「设置 → Trae → 能力」打开「缓存用量回填」后，只在 SSE 缓存计数为 0 时查询计费接口（最多 2 次尝试、总预算 1.5 秒），严格校验 input/output 与 SSE 一致后才回填 `prompt_tokens_details.cached_tokens`；任何失败静默保留 SSE 原始值。仅国内个人账号，默认关闭。
- **配置项**：新增 `streamIdleTimeoutMs`（默认 300000ms）与 `retryPolicy`；多账号签到状态**读取失败**现在显示内联原因（上游 issue #161），不再是一个没有原因的禁用签到按钮。
- **文档**：`THIRD_PARTY_NOTICES.md` 补充 `magpie-community/opencode-trae-auth` 的 MIT 声明。

### 七、怎么升级

三条路径跟 4.20.3 一样，没有配置变化：

| 路径 | 做法 |
| --- | --- |
| GitHub Release 附件 | 到 Release 页下载 `dsh-trae-connect-4.21.0.tgz` 附件（每个版本一个），本地安装 |
| Git 仓库安装 | `dsh plugin --profile desktop add github:zhaov2012/dsh-trae-connect` |
| 本机源码树（开发用） | desktop profile 用 `link:` 指向工作副本；改了 `src/` 要重跑 `pnpm run build` 并重启 DSH |

装完记得**重启 DSH Desktop**，新界面才会生效。

### 与上游的版本关系

本 fork 从 4.20.3 直接并入了上游 **4.20.0–4.20.6**（含 4.20.6 的 `agent-v5` 与 4011 修复）；本 fork 自己那项「每日选剩余积分最多账号」（原计划 4.20.4）和本轮收尾的账号池修复一并进入 4.21.0。**仍只保留国内版 CN 与网页登录**：上游的企业版/国际版目录并集与 `allowTenantConfigured` 在 CN 面板不启用；上游原文中的企业版/国际版说明仅对应上游多供应商版本。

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
| `pnpm test` | **147 个测试文件 / 1948 例全过** |
| `pnpm run verify:privacy` | **17 项全过、无 skip**（图片 OCR 行是 OK 不是 SKIP） |
| 构建 | `.tgz` 里的 `lib/` 由 LF 干净树重建；**不在 DSH 运行中的工作区重建 `lib/`**（宿主以 `link:` 挂源码树） |

本轮收尾新增/改写的用例：`tests/account-pool-route.spec.ts`（批量收到解析后的模型 id、单条/批量认 `modelId` 参数）、`tests/account-pool-store.spec.ts`（过期的限流行不再输出 probe）、`tests/account-pool.spec.ts`（无免费模型回退 `lowest-cost`、空目录才是 `none`）、`tests/card-pool.spec.tsx`（幽灵行只写名单不发 fetch、4011 detail 不显示）与 `tests/pool-4011-heal.spec.ts`。

**Full Changelog**: https://github.com/zhaov2012/dsh-trae-connect/compare/v4.20.3...v4.21.0
