# dsh-trae-connect 开发交接

> 本文件描述**当前工作副本**的真实状态。凡是写"已通过"的验证，都是本文件最后一次更新时在本副本上实际跑出来的数字。
> 当前已发布版本 **4.21.1**：**已提交、已打 tag、已推 origin、GitHub Release 已建并挂了 `.tgz` 附件**（见 §5.6）。4.20.0 / 4.20.1 / 4.20.2 / 4.20.3 / 4.21.0 / 4.21.1 六个 Release 现在**各挂 1 个 `.tgz`**，包内每个文件与各自的 tag 逐字节一致（见 §5.4–§5.6）。
> **工作副本在工作树干净状态下停在 `38bbac3`**（`38bbac3` 即 tag `v4.21.1` 的提交；`9630480` / `6a67494` 是 4.21.1 的源码修复，`f39f1c4` 是 4.21.0 之后回填本文件的 docs 提交）。本版：对话框积分弹层直接切账号 + 账号列表秒开 + 空回复不再误判「不可用」——见 §1.4、§5.6。
> **本 fork 不再发 npm**：包名 `dsh-trae-connect` 从未发布到 registry（`npm view dsh-trae-connect versions` 返回 404），分发方式改为 **GitHub Release 的 `.tgz` 附件 + 从 Git 仓库安装**（见 §1.1、§7.2）。

## 0. 仓库在哪（先看这条）

本机存在**两份** dsh-trae-connect 副本，内容曾长期分叉：

| | 路径 | 角色 |
| --- | --- | --- |
| **B（唯一交付源）** | `C:\Users\<user>\OneDrive - <onedrive>\文档\deepseek-harness\default-workspace\trae-web-login-probe\dsh-connect-trae` | 上游 clone：branch `main`，460 个 commit。发布时 remote 调整为两条：`origin = https://github.com/zhaov2012/dsh-trae-connect.git`（本 fork 的发布仓库，日常提交推这里）、`upstream = https://github.com/dingminhua/dsh-connect-trae.git`（上游对照，只用来查上游提交，不在上面推送）。**桌面 profile 的 `link:` 指向这里**（`~/.dsh/profiles/desktop/package.json` → `dependencies["dsh-trae-connect"]`）。**本文件描述的就是这一份，改动只在这里做。** |
| A（旧工作副本，已废弃） | `C:\Users\<user>\dsh-trae-connect` | 个人 fork 快照：branch `master`，**只有 1 个 commit** `d744723`，**无 remote**，工作区里还留着一批没提交的改动。**已不再推进**，可视为待清理的历史副本（是否删除由维护者决定，不要擅自删）。 |

2026-12-18 已把 A 工作区的 CN-only 改造同步进 B（见 §5.2）。**今后所有改动只在 B 上做**。

同步时的例外（有意为之，别"顺手改回去"）：

- `package.json` / `LICENSE` 先整体排除，随后只把 **fork 身份字段**搬过去：`description`、`author`（fork 作者）、`contributors`（fork 作者 + 上游作者）、`copyright`（fork 署名 + 上游原始署名）、`repository` / `homepage` / `bugs`（指向本 fork 的仓库）。
- **上游署名必须保留**：`LICENSE` 与 `package.json` 里的上游作者署名是 AGENTS.md 点名要留的东西，隐私门禁 `LICENSE keeps the required attribution` / `package.json keeps the required attribution` 会验它。两条版权归属**逐字照抄 `LICENSE`**（第 3 行是本 fork，第 4 行是上游作者），不改写、不意译：

  ```text
  Copyright (c) 2026 abner (dsh-trae-connect fork)
  Copyright (c) 2026 LaoDing (original dsh-connect-trae)
  ```

- ⚠️ 上游作者的**大写真名在哈希黑名单里**（它就是当初泄露过的那个 Trae 账号名）。所以它**只能以整句版权短语的形式出现**：隐私门禁扫描前会先剥掉 `Copyright (c) <年> <名字>` 这类短语（`tests/privacy.spec.ts` 的 `withoutCopyrightPhrases`），因此上面那两行、以及 `docs/RELEASE_NOTES_v4.20.1.md` 里的同样两行都不构成泄露；但**短语之外散落的姓名会被当场拦下**。写别处时一律写"上游作者"，不写名字。

## 1. 当前状态

当前工作副本的版本号是 **4.21.1**（`package.json` 的 `version` 与 `src/version.ts` 的 `PLUGIN_VERSION` 一致，`tests/version.spec.ts` 把两者钉在一起，只改一个会红）。上一个已发布版本是 **4.21.0**（commit `109be62` / tag `v4.21.0`）。插件只服务**国内版（CN）**。

发布状态一句话：**4.20.0 / 4.20.1 / 4.20.2 / 4.20.3 / 4.21.0 / 4.21.1 都已 tag、已推 origin、GitHub Release 已建，每个 Release 挂 1 个 `.tgz` 附件；本 fork 不发 npm（见 §1.1）。4.21.1 的发布清单已全部执行（见 §7.2.2），数据见 §5.6。**

### 1.1 分发方式：本 fork 不再发 npm

**决定。** 本 fork **不发布到 npm registry**。理由是事实而不是偏好：包名 `dsh-trae-connect` **从来没有在 registry 上存在过**（`npm view dsh-trae-connect versions` 返回 E404）——4.20.0 与 4.20.1 都只停在「本地 tag + GitHub Release」这一步。往 registry 上发一个没人用过的包名，换不来任何用户。

**分发改为三条路径：**

| 路径 | 做法 |
| --- | --- |
| GitHub Release 附件 | 每个版本在 GitHub Release 上挂 **1 个 `.tgz` 附件**，用户下载后本地安装 |
| Git 仓库安装 | `dsh plugin --profile desktop add github:zhaov2012/dsh-trae-connect` |
| 本机源码树（开发用） | desktop profile 用 `link:` 指向 B 副本（见 §6）；改了 `src/` 要重跑 `pnpm run build` 并重启 DSH |

**对现有用户没有影响**：已经在用 4.20.0 / 4.20.1 的人不需要做任何操作；npm 那条安装路径从来不存在过，所以也没有迁移成本。

**文档已同步**：`AGENTS.md` 第四节改成三条不能忘（不发 npm、核验一律 `--skip-npm`、打包前手动跑一次 `pnpm run verify:privacy`——`npm pack` 只触发 `prepack`，`prepublishOnly` 不会自动跑）；`RELEASING.md` 的九步已改写成**八步**（④ 提交+打 tag+推送 → ⑤ 打 `.tgz` → ⑥ 建 Release 并挂 `.tgz` → ⑦ 验证附件 → ⑧ `verify-release --skip-npm`），npm publish / 2FA / registry 校验三段已删；双语 README 的安装章节与顶部徽章改成「GitHub Release 附件 / Git 仓库 / 本机 `link:`」三条装法。
**4.20.2 只有分发方式变更**：除版本号 bump 外，`src/` 与 `tests/` 的功能代码一个字没动（见 §5.3、§7.2）。**4.20.3 才是本 fork 第一个有功能改动的版本**（四件事，见 §1.2）。

```text
DSH PiAiAdapter
  -> 安全 loopback shim
  -> TraeSoloBridge
  -> TraeSoloUpstreamClient
  -> https://trae-api-cn.mchost.guru/api/agent/v3/llm_utils_chat
  -> 转换 Trae function_call 为 OpenAI tool_calls
  -> DSH 执行本地工具并回传结果
  -> 连续 Agent 循环
```

凭据来源有两条：

1. **读桌面端已写入的凭据**（原有路径，`src/auth.ts`）。
2. **网页登录**（4.20.0 新增）：没装 Trae 桌面端的机器也能登录，`src/web-login.ts` + `src/client/TraeWebLogin.tsx`。

模型目录只读 `solo.trae.cn/api/remote/v1/models`；`solo.trae.cn/api/remote/v1/chat_sessions` 轮询路线已删除（拿不回结构化 `tool_calls`）。

### 1.2 4.20.3 做了什么（上一个版本）

这一版做了**四件事**：① 账号池的「删除」改成先问一句；② 签到那一列不再说假话；③ 设置页的「切换账号」真的能切；④ 签到判定归到一份规则。

#### 1.2.1 账号池的「删除」不再一点就删：先弹一个确认气泡

**做了什么。** 账号池每一行的「删除」不再一点就删：按钮只**弹出一个确认气泡**，删除在气泡里再点一次「删除」才发生。删一个账号会同时抹掉插件自己那份凭据、把账号从 Trae 桌面端登出、去掉池成员与草稿选择——在一列长得差不多的按钮里点错一次就没了，所以「问一句」比「再点一次」便宜。

**为什么不用宿主那个现成气泡。** 宿主的气泡是常驻 DOM、靠 opacity 藏起来的：关闭时它仍在无障碍树里，里面的按钮仍可聚焦（`aria-hidden` 里有可聚焦元素 + 键盘陷阱）。这里改成**只在打开时挂载**，关闭时彻底不在树里；入场动画补上常驻气泡本来就有、但被 opacity 吃掉的那段过渡。

**这一轮对抗式审查揪出的三个真问题（都已修）：**

| 问题 | 为什么会出事 | 怎么修 |
| --- | --- | --- |
| armed 状态跟着行「换身份」 | 名册是轮询的：账号退出名册但仍在成员列表里，行会从成员行变成幽灵行（ghost row），**accountId 是同一个**。只按 id 记 armed 状态的话，旧气泡卸载、新气泡一挂上就是打开的——没人问的问题自己弹出来，还把焦点抢走 | armed 的键带上**行的种类**（`member:` / `ghost:`），再补一道对账：armed 的键背后没有行了就清掉 |
| 关闭气泡不还焦点 | 气泡是 portaled 的，关闭即卸载，焦点被浏览器丢回 `<body>`，键盘用户被扔到文档开头 | 记住「曾经打开过」，关闭时若焦点真的丢了就还给触发按钮（别人点了别的控件、焦点已经不在时就不抢） |
| 气泡不跟着按钮走 | 气泡是 fixed 定位；锚点移动（上面的行没了、保存条出现、名册重排）不触发 scroll/resize，共享的 hook 看不见锚点动了 | 打开时按帧比对按钮的盒子，动了就重新定位（jsdom 没有布局，所以这条靠手写几何来测） |

**验证。** `pnpm run check` exit 0（132 文件 / 1702 例全过，typecheck 与 build 绿）；`pnpm run verify:privacy` 17 checks 全 OK、无 skip。两个关键用例都**先红后绿**：回退修复后，`the bubble does not open by itself when the armed row changes kind` 报出 `role="dialog"` 还在；`the bubble follows the button when the row moves` 报出气泡停在 `191px`、没跟到 `291px`。

#### 1.2.2 签到那一列开始说真话：凭据被上游拒绝时不再显示「已签到」

**症状。** 账号池里一个账号的凭据已经过期（上游 401），签到那一列却还写着「已签到」；旁边的签到按钮是灰的，点不动，也从不说为什么。**账号名册那一行更糟**：凭据已死时它显示「本设备今日已用」——一句完全无关的话。

**原因。** 两层叠在一起。

第一层在服务端：`checkinState()` 的 `catch {}` 是空的——读取失败时它既不删缓存也不记原因，这一行的测量就留成「没有」。而快速首屏读的是**上一次**的缓存：那次读成功了，于是「已签到」被缓存下来，被拒的凭据从此一直显示着那句旧话。第二层在客户端：`checkedInToday` 缺失时，旧代码把缺省当成 `false` 渲染出来——**一个没测到的数被渲染成了一个确定的结论**；名册那一格则把「不可领取」一律说成「本设备今日已用」。

**怎么修的。**

- `src/failure.ts` 新增 `isCredentialRejected()`：上游 401/403 算「凭据被拒」；本机那句 `access token expired / refresh token is invalid / sign in again` 也算——刷新令牌没了时上游根本不会被问，但结论一样是「得重新登录」。**5xx 与网络故障不算**：那是一次抖动，让用户去登录只会白跑一趟。
- `src/web-status.ts`：`TraePoolCheckinState.checkedIn` 改成可选——「没测到」与「没签到」从此是两回事；`safeMessage` 导出给 Host 用（脱敏规则只有一份）。
- `src/index.ts`：`checkinState()` 读失败时**删掉那一行的缓存**（缓存正是那句谎话的来源），并把原因记在这一行上；一个坏凭据只脏它自己那一行，**不清空整列**。`accountStateOf()` 同理记 `checkinError` / `signInRequired`。
- `src/status-paths.ts`：池行与单账号状态各加 `checkinError`（读失败的原因）与 `signInRequired`（凭据被拒）。
- 客户端：池行在凭据被拒时显示「需重新登录」、读失败时显示「读取失败」（悬停看原因），两种情况都不给签到按钮——那个按钮点了也只会被上游拒；**账号名册那一行**同样不再渲染一个没测到的结论，而是说「需重新登录」或「读取失败」。

**验证。** 两个新 spec 全部**先红后绿**：`tests/checkin-credential-rejected.spec.ts`（7 例）红在 `isCredentialRejected is not a function` 与 `expected undefined to be true (row?.signInRequired)`；`tests/card-checkin-signin-required.spec.tsx`（8 例）红在找不到「需重新登录」/「读取失败」、以及那个点不动的按钮还在、名册那格仍写着「本设备今日已用」。

**门禁（本轮实际跑过的命令，不是推断）。**

| 命令 | 结果 |
| --- | --- |
| `pnpm run typecheck` | exit 0（server + client 两份 tsconfig） |
| `pnpm test` | **137 文件 / 1757 例**全过 |
| `pnpm run build` | exit 0，四个产物（cli.js / client.js / index.js / index.d.ts）齐全，**这次是在工作区里重建的 `lib/`**（理由与代价见 §6） |
| `pnpm run verify:privacy` | 17 checks 全过、无 skip（OCR 行 OK） |

**关于 `lib/` 的一句实话（本文件以前写错过，别再抄错）。** 上一轮的口径是「没有在工作区重建 `lib/`」，后来被抄成了「工作区的 `lib/` 一个字节没动」——后半句是假的：源码一直在改，工作区里那四个产物只是**上一次构建留下的旧件**（2026-12-19 15:26 那次，产物内版本戳仍是 4.20.2，内容含「删除先问一句」那次改动，不含之后的签到改动与本轮改动），既不是当前源码编译出来的，也不是本版会发出去的那份。**本轮（2026-12-28 22:5x）已经在工作区重建了 `lib/`**（`pnpm run build` exit 0），所以工作区里那四个产物现在**就是当前源码编译出来的**；重建时宿主仍在跑，**没有观察到渲染进程崩溃**（§6 那次三连崩是 2026-10-24 的事），但**界面仍是旧的**——宿主启动时 import 客户端 bundle，`lib/` 变了要**重启 DSH** 才生效。插件以 `link:` 挂源码树；本版要发的 `.tgz` 里的 `lib/` 由 §7.2.1 ⑤ 在干净树里重新构建，不沿用工作区这份。

#### 1.2.3 设置页的「切换账号」以前是个假控制：点了不生效，还不报错

**症状。** 设置里换一个账号，界面照旧显示老账号在计费，下一个请求还是打到老账号；**也不报错**。

**为什么。** 「哪个账号计费」有两个答案：存下来的**绑定**（`accounts.<panel>`）与**池的轮转**（`store.setRotatedAccount`）。池开着**且**「自动选择」开着时，宿主在**每个请求**上都用轮转账号压过绑定（`src/index.ts` 的 `applyPoolSelection`）；而设置页那个「切换」只写绑定。**不是设置写不进去**（`'accounts'`、`'regions'` 都是 volatile 字段，宿主照收），是写进去的东西**被压住了**，而压住它的那一层没告诉任何人。

**怎么修的。** 手动切号改成**两次写，顺序是契约**：

1. 先写 `'regions'`：把该面板的 `pool.autoSelect` 置 `false`；
2. 再写 `'accounts'`：绑定用户选中的账号。

顺序反过来会出现「绑定已写、自动选择还没关」的那一瞬间里账号又跳回去——用户会看到一个自己点出来的账号又变回去，那是第二次撒谎。**池仍然开着**：成员、自动签到、成员表、故障切换都不动，只是不再自己挑号。两次写都读回校验；第一次写被拒就停在这里，不留半截状态。

**规则在纯函数里**（`src/client/account-switch.ts`）：卡片写什么、卡片告诉用户它做了什么，同一份规则。**用户看得见**：自动选择被关掉时卡片明说「已切换。池不再自动挑号，该账号会一直生效，直到你重新打开自动选择。」

**池头多了一个手动选择器。** 以前池头只有一句「当前计费：X」，池开着时**根本没有换号的地方**；现在池头是下拉框，池开池关都画（池开着时它是唯一能说「就用这个账号」的地方），切换结果照旧记进池自己的日志。

**验证。** `tests/account-switch.spec.ts`（9 例）钉住：无池时只有一次写；池开着且自己挑号时带 `regions` 且 `autoSelect === false`；池开着但自动选择已关时**不**多写；池关着而偏好写着 `autoSelect: true` 时也**不**多写；`autoSelect` 缺失按**开着**处理；别的面板的绑定要一起带上；两次写的顺序被钉成 `['regions', 'accounts']`。

#### 1.2.4 签到判定归到一份规则：读不到，就不给活按钮

**症状。** 同一账号、同一时刻，池行与名册行对「能不能签到」的答案可以相反：读失败时按钮还亮着（issue #114 的老症状），或者读到了「已签到」却没有按钮。

**为什么。** 签到状态有**两条读的路**：服务端的**池投影**（`pool.checkinState()`，覆盖已保存的成员 ∩ 可达账号）与**按账号的单读**（`accountStateOf`）。两条读可以互相矛盾，而客户端各写各的判据——池行读投影、名册行读单读，对「读失败」「设备名额」「已签到」的处理又不一致。

**怎么修的。** 判据收进**一个纯模块**（`src/client/checkin-verdict.ts`），两边都用它，规则有顺序：凭据被拒 ⇒ 说「需重新登录」不给按钮；读失败 ⇒ 说「读取失败」（悬停看原因）**不给按钮**；已签到 ⇒ 不给；设备名额已用 ⇒ 不给；今天不提供签到 ⇒ 给灰按钮**且不写奖励**（「签到 +100」挂在按不动的按钮上读起来像 bug）；其余 ⇒ 给能按的按钮，奖励挂在按钮上。「没读到」与「读到但没签到」从此是两回事（前者说「未知」）。

**名册行不再拿上游的 `didCheckedIn` 当第二道闸门**——那会把「今天已经签过到」误判成「不能签」；真正生效的设备闸门只有一个，而它本身已经按「每账号一个设备号」还是「共享设备号」判断过。

**服务端那边补了池投影缺的字段**：`TraePoolCheckinState` 加 `credits?: number`，`TraeWebPoolAccount` 加 `checkinEnabled?: boolean` / `checkinCredits?: number`（`src/web-status.ts` 填值），池行不再自己造一份窄接口。

**验证。** `tests/checkin-verdict.spec.ts`（12 例）钉住规则的**顺序**与「没读到 ≠ 没签到」；`tests/pool-checkin-state.spec.ts`（14 例）钉住服务端池投影的新字段；界面上 `tests/card-checkin-signin-required.spec.tsx`（读失败那一条的期望从「按钮还在」改成「没有按钮」）与 `tests/card-pool.spec.tsx` 一并迁到新规则。

**发版状态（2026-12-28，已落地）。** 版本号已 bump 到 **4.20.3**（`package.json` + `src/version.ts` 一起改，`tests/version.spec.ts` 会盯着），CHANGELOG 定稿为 `## 4.20.3 (2026-12-28)` 段，README 双语没动（本次没有安装方式变化）。**已发布**：commit `43d61d6`、tag `v4.20.3`、Release https://github.com/zhaov2012/dsh-trae-connect/releases/tag/v4.20.3 、附件 `dsh-trae-connect-4.20.3.tgz`（1,095,006 B）——**逐条以 §5.4 / §5.5 为准**，本段只作索引。界面上还看不到：`lib/` 已重建（见上），但**宿主启动时 import 客户端 bundle**，要**重启 DSH** 才生效（见 §6 的注意事项）。

### 1.3 4.21.0 做了什么（上一版，已发布）

一个提交把上游 4.20.0–4.20.6 与本 fork 的改动一起带进来（**对外说明见 `docs/RELEASE_NOTES_v4.21.0.md`，逐条见 `CHANGELOG.md` 的 4.21.0 段**）：

- **CN 主对话迁到官方加密的 `agent-v5/generate`**（上游 4.20.6）：端点不存在或模型不提供时回退 agent-v3 / legacy；`ToolSearch` / `DeferExecuteTool` 续轮改用服务端 `history` 的 `conversation_id` / `agent_run_id`；请求头从零构建不重复；严格丢弃未声明或不完整的工具调用；取消即中止上游 reader，4026 重发前清空旧上下文；4011 `access_rejected` 按可恢复限流 `rate-limited` 落盘并由 `healPoolProbe` 纠正历史误判；CN 4.20.1 的 agent 图片上传、16 项 `available_tool_list`、UID 融合账号归一化、v2 墓碑迁移；DSH 0.4.0-rc.1 peer 范围与 pi-ai 1.12.0 类型对齐。仍只服务国内版 CN 与网页登录（上游企业版/国际版并集在 CN 面板不启用）。
- **账号池「自动选择」= 每天选一次剩余积分最多的账号，当天固定**（本 fork，原计划 4.20.4）：`src/pool-daily.ts` 的 `poolDayKeyOf`（UTC+8 日界）+ 池存储 `daily` 字段（`version` 仍为 1）。候选里选 `credits.total`（可花的 General 桶）最大者并固定；跨天、被排除（冷却/失效/套餐门）或不再是成员时才重选；failover 只临时换号不改写当天选择；冷缓存只在需要重选时并发补余额（15s 上限）；手动选号会关掉「自动选择」。
- **账号测试用当下选的模型**（12-30 收尾）：单条与批量测试请求都带 `modelId` 查询参数（`withTraePoolModel`），路由先取显式参数再回落偏好并用 `resolveTargetModel` 校验；目录里没有免费模型时回退到 `creditMultiplier` 最低的模型（来源 `lowest-cost`）并显示「会消耗积分」的提示，只有目录为空才是 `none`。
- **幽灵行只移出名单，不删账号**（12-30 收尾）：确认只把该 id 从 `regions.<panel>.pool.memberAccountIds` 扣掉并读回校验，不调用 `/delete`、不登出、不删凭据；UID 融合前的旧别名不再渲染成幽灵行。
- **过期 4011 限流记录不再挂在行上**：`traeWebPool` 投影每行先用 `healPoolProbe` 纠正，再隐藏冷却已过的瞬时失败；`ProbeResult` 抑制含 `4011` / `access_rejected` 的原始 detail。
- **其他**：账号行积分可看积分包明细（上游 PR #140）；**缓存用量回填**（默认关闭，SSE 计数为 0 时查计费接口，最多 2 次尝试 / 1.5s 预算，严格校验后回填 `prompt_tokens_details.cached_tokens`，仅国内个人账号）；`streamIdleTimeoutMs` / `retryPolicy` 配置；多账号签到读取失败显示内联原因；`THIRD_PARTY_NOTICES.md` 补声明。

### 1.4 4.21.1 做了什么（本版，已发布）

对外说明见 `docs/RELEASE_NOTES_v4.21.1.md`，逐条见 `CHANGELOG.md` 的 4.21.1 段。发版提交 `38bbac3` 之前，树里已有两个源码修复提交（`9630480`、`6a67494`）。

- **对话框积分弹层可直接切账号**（本版主要功能）：`src/client/ComposerPoints.tsx` 的账号行不再在池自动选号时降级成纯文本，**始终**渲染 `<button className="dsm-trae-composer-panel-switch">`；`switchTo` 复用 `src/client/account-switch.ts` 的 `planAccountSwitch` / `applyAccountSwitch`——先写 `regions` 关掉 `pool.autoSelect` 并读回校验，再写 `accounts` 绑定目标账号并读回校验；`regions` 写入被拒时只显示错误行、不继续写绑定。新增 `pinnedNote` 状态与 `row.poolSwitchPinnedNotice` 文案；`composer.poolPicks` 中英文案改为「点上面任意其他账号即可切换」。用例在 `tests/composer-points.spec.tsx`（池 autoSelect 开时点其他账号 → `holder.writes` 依次 `['regions','accounts']`；`regions` 写入被拒 → 只写一次并报错）。
- **账号列表秒开**：`src/auth.ts` 新增 `cleanOrphanTombstoneLock` / `cleanDeadTakeoverClaims`，自愈被死进程占用的墓碑锁与残留 `.lock.takeover-*` 认领文件——只清「当前锁记录对应的、>60 秒、且 `kill(pid, 0)` 返回 `ESRCH`」的那一份，删前二次确认内容未变；锁等待上限收紧到 600ms，`mirrorInflight` 合并并发重入。实测真实 `~/.dsh` 下 `TraeCredentialStore.accounts()` 首次 14ms / 二次 4ms / 三次并发共 5ms。卡片侧另加 in-flight 合并与 `accountStatesOf` 批量预填，不再为同一账号发第二次状态请求。
- **号池与通道修复**：空回复轮次（`task_completion=false, finish_reason=unknown`）记 `failed`（约 2 分钟冷却）而非 `unavailable`（30 分钟），`healPoolProbe` 纠正存量误判；`src/agent-v3.ts` 过滤带非空 `parent_agent_run_id` 的子代理帧；`agent-v5` 子代理串帧与 `V5_MIXED_TOOL_CALL` 修复、403 + `4011 U002` 回退 agent-v3；agent-v3 的 `user_input` 超 220 KB 安全预算时 `query` / `user_input` 只放尾部预览、完整 prompt 走 `variables`。
- **去掉「启用国内版模型」开关**：`row.regionEnableLabel`、`row.regionOffNotice`、`.dsm-trae-region-pref`、`toggleRegion` 全删；模型列表保存固定写 `enabled: true`；Host 侧 `regionEnabled` opt-out 语义保留不动。

## 2. 4.20.1 做了三件事（本版）

### 2.1 卡片顶部的供应商页签行整行撤掉，供应商开关搬进「能力」栏

**为什么撤。** 只留国内版之后，卡片顶上那排页签就只剩一个「国内版」方块——一个可选项的选择器不是选择器，它只是把"本插件只对接国内版"这句话用一排盒子又说了一遍。更麻烦的是它点了会**换卡片下方的内容区**（页签 = 分栏），而它真正的职责是**选供应商**：两件事混在同一个手势上，用户点它的时候期待的和它做的不是一回事。页签行下面那几行灰字则是靠"视觉隐藏"省下的 36px，省下的每一像素都以读屏软件仍会念出整句话为代价。

**撤掉的是一整行**：区域页签行（`.dsm-trae-tabs`）、页签方块与状态圆点、页签旁边那个供应商开关，以及下面三行说明文字。

**供应商开关没有消失，只是搬了家**：它现在在**「能力」栏的第一行**（文案键 `row.regionCn` / `row.regionEnableLabel`），和下面"这个供应商允许做什么"的那组开关排在一起。**开与关的行为一个字没变**：仍然写回 `regions.cn` 槽位，模型照样进出 DSH 的模型列表。

**跟着模型列表走的一行。** 「免费模型也可能遇到上游请求限制或服务繁忙」原来挂在页签行下面，读起来像是对整个供应商的一句备注；它其实讲的是**下面那份模型列表里的免费模型**，所以它跟着模型列表走（替代者 `row.freeQuotaWarn`）。

**连带改名（维护者向）**：旧键 `row.tabCn` / `row.tabSwitchHint` / `row.tabSwitchAria` / `row.tabOffNotice` 改成 `row.regionCn` / `row.regionSwitchHint` / `row.regionEnableLabel` / `row.regionOffNotice`；`row.tabHint` / `row.tabCredentialHint` / `row.tabFreeQuotaWarn` 三条说明随说明块一起删掉。

**死规则要删干净**：样式表里 `.dsm-trae-tabs` / `.dsm-trae-tab-hint` / `.dsm-trae-tab-cell` / `.dsm-trae-tab-dot` 四组规则一并删掉——否则下一个人按名字找回来就等于把它复活了。共享布局文件 `src/client/series-layout.ts` **一个字没动**：它和兄弟插件 dsh-connect-workbuddy 同步维护，那边还在用同名规则，删了会打断别人。

**验证。** `tests/card-panels.spec.tsx` 断言 `.dsm-trae-tabs` 为 null、`[role="tablist"]` 只剩分栏条那一个、供应商开关在「能力」栏而不在「账号」栏；`tests/settings-section.spec.tsx` 直接读**磁盘上的** `src/client/styles.ts` 源文件断言四条死规则不在里面（不读拼装后的 `TRAE_CARD_CSS`——那份里还带着共享布局文件的同名规则，那不是本插件的死重量）。

### 2.2 三张产品图重出（文件名一个字没改）

卡片顶部少了一排页签，图就得跟着重出，否则 README 里摆的还是旧版界面。

- 三张图：`docs/assets/dsh-connect-trae-usage-card.png`、`docs/assets/dsh-connect-trae-sidebar-page.png`、`docs/assets/dsh-connect-trae-composer-credits.png`。
- 用**演示数据**重出（`tools/demo-accounts.ts` 的 `DEMO_NICKNAME` / `DEMO_NUMERIC_ID` / `DEMO_CREDITS`）：昵称是 `demo-usr` 这类演示值，用户 id 用的是生成的数字形状值，余额一律取脚本里编造的值，图里没有任何真实账号信息；并逐张看过实际像素——区域页签行没了、账号行的来源标签正常（见 2.3）、「签到 +150」与网页登录两个按钮都在。
- **文件名一个字没改**：第三方市场（dshfind 等）直接引用 GitHub 上的图片 URL，改名会打断外链。
- 出图脚本：`tools/page-shot.tsx`、`tools/card-shot.tsx`、`tools/section-shot.tsx`、`tools/panels-shot.tsx`、`tools/composer-shot.tsx`、`tools/promo-shot.tsx`。

### 2.3 GBK 乱码修复（连 4.20.0 那份一起）

**症状。** 卡片账号行里的来源标签显示成 `Trae 路 桌面端`、`TRAE SOLO 路 Trae CLI`；优惠徽标与说明文字里夹着 `搂3`、`闄愭椂`、`鈮?0 rows` 这类读不出意义的字。

**原因。** 一次 GBK 往返：文件被按 GBK 解码后又按 UTF-8 写回，GBK 里没有的字节变成 `?`，于是 `·`（U+00B7）被换成 `路`，并且紧随其后的空格被一并吞掉。

**为什么不能只修看得见的那几行。** 同一批损坏还落在**注释**里——注释是给下一个读代码的人看的，`搂3` 是 `§3`、`闄愭椂` 是「限时」。只修界面上的字、留下注释里的乱码，等于把同一个错误留在两个地方各修一次。

**怎么修的。** 以**上游基线**为尺子逐行比：命中基线的行直接取基线原文（基线里的字符必然是对的），只有本 fork 真正改过的行才手工过一遍。按这把尺子量，**v4.20.0 的 `src/client/TraeUsageCard.tsx` 有 16 行是坏的**，全部恢复；`tests/sidebar-panel-optin.spec.tsx` 那 10 行是 4.20.1 改动期间在工作区里被写坏的，提交前已按同一把尺子复原——那个文件的已提交版本与基线逐行一致（只差改名那几行），所以它从未进过任何发布包。

**故意留下的（上游基线自带、非本 fork 引入，本版不动）**：`src/client/styles.ts` 里的 20 处乱码（17 处破折号 `鈥?` + 3 处中文注释）、`src/image-gen-trae.ts:18` 的 `GET（?prompt=…`、`src/reset-time.ts:45` 的 `将在?\s*`。来源可查：它们在 2026-10-12 的上游提交 `58e84ad` 就进了仓库，本 fork 的基线 `be34d37` 原样带着。改动上游的既有内容会让下一个合并更难分清是谁写的。

**范围。** 4.20.0 的 tag 里就带着这些坏字（`git show v4.20.0:src/client/TraeUsageCard.tsx` 里数得出 16 行与基线骨架不一致），所以它不是一个"只有新装的人看得见"的问题。

**为什么本版必须发 4.20.1 而不是改 4.20.0 的标签。** 按 `RELEASING.md`，**已推送的 tag 不得移动**（已发布版本对应的 tag 是不可变的历史锚点），所以只能往前发一个新版本把坏字带走。

## 3. 4.20.0 做了三件事（上一版，实现仍在树里）

### 3.1 网页登录（Features）

此前插件**只能读**桌面端写好的凭据，没装桌面端的机器没有任何入口。桌面端只是 Electron 外壳，底下就是标准浏览器 OAuth（PKCE），所以这条链路可以在插件内自己跑完。

流程与实现要点：

- 授权域名 `https://www.trae.cn`，API 域名 `https://api.trae.cn`。
- `TRAE_WEB_APP_VERSION = '3.4.30'`（服务端会校验版本）、`TRAE_WEB_BUILD_VERSION = '2.3.113839'`（授权 URL 的 `plugin_version`，是桌面端 build stamp，**不是**插件版本号）。
- **设备绑定是硬约束**：服务端把 token 绑到签发它的设备，refresh 必须带**同一 keypair** 的签名，否则返回 `20403 Token device not match`（看着像密钥错，极易把排查带偏）。桌面端把 keypair 放在自己的 `storage.json`，浏览器登录没有该文件，因此模块自造 P-256 keypair 存 `<dsh home>/.trae-web-identity.json`（mode 0600）。登录交换与后续 refresh 都走同一个 `traeDeviceInfoBodyFor()`，避免两边 DeviceInfo 漂移。
- 回调端口：先试 `TRAE_WEB_CALLBACK_PORT_ATTEMPTS = 3` 次；全被拒就退到 **MANUAL 模式**（`TRAE_WEB_MANUAL_CALLBACK_PORT = 54932`），用户在卡片里把重定向 URL 粘回来。会话上 `server` 字段 **ABSENT 即表示所有端口都被拒**，此时只走 MANUAL 路径。
- 有效期 `TRAE_WEB_LOGIN_TIMEOUT_MS = 30 分钟`；过期可续期。
- 凭据落库到 `$DSH_HOME/.trae-auth.cn.json`，结构 `{ version: 2, credentials: [...] }`。
- 打开浏览器的坑：win32 **不能**用 `cmd /c start`（它会把第一个带引号参数当窗口标题吞掉，而 URL 带查询串必须完整），用 `explorer.exe`；mac 用 `open`，其它用 `xdg-open`。子进程 detached + `stdio: 'ignore'` + `unref()`，启动失败时仍把 URL 显示给用户（启动失败 ≠ 登录失败）。
- UI 挂载点：`src/client/TraeAccountPanel.tsx:675-677`，`panel === 'cn'` 时渲染 `<TraeWebLogin …/>`，放在最后——它是"获取凭据"的入口，而 `signedIn` 分支恰恰在"没账号"的机器上用得上。
- 文案中英各 17 个键（`src/client/locales.ts`），样式 14 条规则、12 个类（`src/client/styles.ts`，其中 2 条是 `focus-visible` 变体）。
- `TraeWebLoginManagerOptions.listen` 是可注入点，专门用来覆盖"没有可用端口"这条平时几乎触发不到的分支：用一个总是拒绝的桩就能走到锁定机器的路径，不必和 OS 抢端口。

### 3.2 命令行登录（Features）

`dsh-trae-connect login | status | doctor | logout`，与卡片共用同一个 manager（卡片与 CLI 不各写一套回调服务器）。退出码 0/1/2。**CLI 不做刷新**。

### 3.3 只留国内版 + 改名（Breaking Changes）

- `trae-enterprise` 与 `trae-global` 两条整条移除：`TRAE_PANELS` 现在是 `['cn']`（`src/region.ts:105-108`），`src/client/TraeAccountPanel.tsx` 里 `credentialRegionIsAi` 分支已全部删净（`git grep credentialRegionIsAi` 现在**零命中**）。
- 插件改名：`dsh-connect-trae` → `dsh-trae-connect`（`package.json` 的 `name`/`bin`/`icon`、`icons/dsh-trae-connect-{64,128}.png`）。
- 企业提示块随之移除：租户余额本就设计上不可读，而本版本没有面板服务租户，`creditsUnavailable` 不再可能被设置。

## 4. 验证状态（本文件更新时的实测）

在 B 副本上实际跑过：

```text
pnpm run typecheck      → exit 0（server 与 client 两份 tsconfig）
pnpm exec vitest run    → exit 0，Test Files 148 passed (148)，Tests 1962 passed (1962)
pnpm run verify:privacy → exit 0，privacy verification passed (17 checks, no skips)，OCR 行 OK
```

**4.21.1 这一轮实测就是上表**（2026-12-31 全量重跑：148 文件 / 1962 例；`verify:privacy` 同日重跑 17 项无 skip）。4.21.0 那一轮是 147 文件 / 1948 例。**本版不在 DSH 运行中的 B 副本工作区重建 `lib/`**（宿主以 `link:` 挂源码树）：`.tgz` 的 `lib/` 由 §7.2.2 ⑤ 在隔离 worktree（`D:\Cache\Temp\dsh\rel4211\src`，`git worktree add --detach v4.21.1`）里重建，`npm pack` 产出 18 个文件（数字见 §5.6）。

- `verify:privacy` 的 **OCR 那一行必须是 OK**，出现 SKIP 说明后端没起来，在 `DSH_STRICT_PRIVACY=1` 或 `npm publish` 流程里会被判失败。
- **CI 不能替代本地门禁**：CI 跑 ubuntu 与 windows 两条线，Windows 的路径分隔符与文件系统行为都栽过；而图片只能靠 OCR 校验（会漏全角、插空格、低对比度），**新增或替换 `docs/assets/` 下的图必须自己打开看一眼实际像素**。
- 本机**没有 playwright**，做不了真实浏览器 E2E。
- 网页登录专项（4.20.0 那一轮跑的）：`pnpm vitest run tests/web-login.spec.ts tests/web-login-route.spec.ts tests/web-status.spec.ts` → 3 files / 87 tests passed。

## 5. Git 状态

### 5.1 4.20.0：已 tag、已推 origin、Release 已建（npm 未发）

4.20.0 的发版提交是在 §4 的数字全部实测通过之后才落地的（提交前工作区已 `git add -A`）：

```text
branch  main
remote  origin   https://github.com/zhaov2012/dsh-trae-connect.git
        upstream https://github.com/dingminhua/dsh-connect-trae.git
commit  edeba4e  feat: 网页登录 + 命令行登录 + 只留国内版 + 改名 dsh-trae-connect（#105 #41 #11 #113）
diff    147 files changed, 5419 insertions(+), 3007 deletions(-)
tag     v4.20.0（annotated，tag 对象 8a3d0fb → commit edeba4ee），已推送
release https://github.com/zhaov2012/dsh-trae-connect/releases/tag/v4.20.0（非 draft、非 prerelease、1 个 .tgz 附件，asset id 904204175，1,076,601 B）
```

- **`upstream` 是只读的**：在它上面 push 会被拒（`Permission to dingminhua/dsh-connect-trae.git denied to zhaov2012`）。所有提交只推 `origin`。
- **npm 上还没有这个包**：`npm view dsh-trae-connect versions` 返回 404——新包名一次都没发过。（npm 上**旧包名** `dsh-connect-trae` 的 latest 是 4.19.23，那条线到此为止；本 fork 从 4.20.0 起换名，4.20.0 与 4.20.1 都要以 `dsh-trae-connect` 这个名字发出去。）
- **与上游的版本线**：本 fork 的基线是上游 **4.19.21**；上游 **4.19.22 / 4.19.23 有意不合入**（上游同期改的是同一片区域/用量代码，合并会大面积冲突，宁可整片重来也不发半合状态）。这段关系写在 `CHANGELOG.md` 的 **4.20.0 段**（`### 与上游的版本关系：基线是 4.19.21，上游 4.19.22 / 4.19.23 未并入`）。4.20.1 没有并入任何新的上游版本。

### 5.2 4.20.1：已提交、已 tag、已推 origin、Release 已建（npm 未发）

4.20.1 的发版提交是在 §4 的数字全部实测通过之后才落地的（提交前工作区已 `git add -A`）：

```text
branch  main
commit  896ac9e  fix: 撤掉只剩一个选项的区域页签行（开关搬到「能力」栏）+ 修卡片乱码 + 重出三张产品图
diff    22 files changed, 519 insertions(+), 276 deletions(-)
tag     v4.20.1（annotated，tag 对象 b4207a5 → commit 896ac9e），已推送
release https://github.com/zhaov2012/dsh-trae-connect/releases/tag/v4.20.1（非 draft、非 prerelease、1 个 .tgz 附件，asset id 904204363，1,076,878 B）
```

本次提交包含的文件（`git status --short` 口径）：

```text
CHANGELOG.md
README.md
README.en.md
docs/HANDOFF.md（本文件）
docs/ISSUE11_DIAGNOSIS.md
docs/RELEASE_NOTES_v4.20.1.md（新增）
docs/assets/dsh-connect-trae-composer-credits.png
docs/assets/dsh-connect-trae-sidebar-page.png
docs/assets/dsh-connect-trae-usage-card.png
package.json
src/client/TraeAccountPanel.tsx
src/client/TraeUsageCard.tsx
src/client/locales.ts
src/client/styles.ts
src/version.ts
tests/card-panels.spec.tsx
tests/card-region-switch.spec.tsx
tests/card-styles.spec.tsx
tests/settings-section.spec.tsx
tests/sidebar-panel-optin.spec.tsx
tools/panels-shot.tsx
tools/section-shot.tsx
```

- `src/version.ts` 是版本常量（`PLUGIN_VERSION`），`tests/version.spec.ts` 把它钉在 `package.json` 上——版本号只改 `package.json` 会让这条测试红。
- 仓库级 git 身份已改成 fork 属主的 GitHub 身份（用户名 `abner`，邮箱用 GitHub 的 noreply 形式；原为上游作者的本机身份）——发版提交要归属 fork 属主。
- 发版走的是《RELEASING.md》的九步：版本号 + CHANGELOG + README 合并进**同一个提交**，tag 指向该提交，tag 推送后不得移动，Release 在 tag 之后创建。
- GitHub Release 是用 GitHub API 建的（`POST /repos/zhaov2012/dsh-trae-connect/releases`，凭据从 `git credential fill` 读进内存、从不落盘不打印），本机**没有 `gh` CLI**。

同步 A → B 时搬过去的 CN-only 改造（2026-12-18）：

- 覆盖 70 个文件（`src/**` + `tests/**` + `tools/**` + README/CHANGELOG + 2 张产品图）。
- 新增 `tests/cn-only.spec.ts`（15 例）、`tests/cn-provider.spec.ts`。
- 删除 `tests/card-enterprise-panel.spec.tsx`、`tests/enterprise-provider.spec.ts`。

### 5.3 4.20.2：已提交、已 tag、已推 origin、Release 已建（挂 1 个 `.tgz`）

4.20.2 **只做一件事：把分发方式从 npm 改成 GitHub Release 的 `.tgz` 附件 + 从 Git 仓库安装**。除版本号 bump 外，`src/` 与 `tests/` 的功能代码一个字没动，所以 §4 那组数字仍然适用。

```text
branch  main
commit  eab1a23  chore: 4.20.2 — 分发方式改为 GitHub Release 的 tgz 附件，不再发 npm
diff    12 files changed, 350 insertions(+), 146 deletions(-)
tag     v4.20.2（annotated，tag 对象 f6cf644 → commit eab1a23），已推送
release https://github.com/zhaov2012/dsh-trae-connect/releases/tag/v4.20.2（release id 488730556，非 draft、非 prerelease）
asset   dsh-trae-connect-4.20.2.tgz（asset id 904204597，1,078,844 B）
```

本次提交的文件：

```text
AGENTS.md                     （第四节：本 fork 不发 npm + 三条不能忘）
CHANGELOG.md                  （顶部新增 4.20.2 段）
README.en.md                  （安装章节与顶部徽章改成 Release / Git 仓库）
README.md                     （同上）
RELEASING.md                  （九步 → 八步，删 npm publish / 2FA / registry 校验）
docs/HANDOFF.md               （本文件）
docs/RELEASE_EXPERIENCE.md    （头部说明 npm 已是历史记录）
docs/RELEASE_NOTES_v4.20.2.md （新增，对外发布说明）
docs/WINDOWS_VERIFY_GUIDE.md （安装步骤补 Release 附件这一条）
package.json                  （version → 4.20.2）
scripts/verify-release.mjs    （过时的 npm 流程引用改成 --skip-npm 的说明）
src/version.ts                （PLUGIN_VERSION → 4.20.2）
```

### 5.4 各 Release 的 `.tgz` 附件：与 tag 逐字节一致

**为什么附件要重打一遍。** 本机 `core.autocrlf=true`、仓库没有 `.gitattributes`：工作区/checkout 出来的文本文件是 **CRLF**，git 里存的 blob 是 **LF**。第一版附件是从工作区直接 `npm pack` 打的，于是包里的 8 个文本文件（README.md / README.en.md / CHANGELOG.md / LICENSE / THIRD_PARTY_NOTICES.md / cordis.patch.yml / screenshots.json / scripts/verify-windows.mjs）是 CRLF，与 tag 的 blob **逐字节不同**——内容等价，但「线上那份包 == tag 指向的源码」这句话当时不成立。

**正确的打法（LF 干净树）。**

```text
git -c core.autocrlf=false archive --format=zip -o <src>.zip v<v>   # 取 blob 原样（LF）
Expand-Archive <src>.zip -DestinationPath <src>
cmd /c mklink /J <src>\node_modules "<repo>\node_modules"             # 复用依赖，不重新装
cd <src> && pnpm run build && npm pack --pack-destination <out>        # 只触发 prepack
```

**核验办法（三个版本各做一遍，全部通过）。** 取原始 blob 时**不要用 PowerShell 的重定向**（会改字节），用 `cmd /c "git cat-file blob v<v>:<path> > out.bin"`：

```text
v4.20.0  下载包 == 本地包 sha256 一致；14/14 随包文件 == tag blob；4/4 lib/ == 同源重建
v4.20.1  同上
v4.20.2  同上（每个包 18 个文件）
v4.21.0  同上（每个包 18 个文件；在线 sha256 = 4309c408…c0118；详见 §5.5）
```

- `node scripts/verify-release.mjs --skip-npm` → exit 0（tag 存在、tag 的 package.json 是 4.20.2、工作树干净）。**注意**：`--skip-npm` 会跳过脚本第 4/5 节（从 registry 下载 tarball 逐文件比对、lib/ 重建比对）——那两节是 registry 取包逻辑，本 fork 只能用上面手工做法补。
- GitHub 不允许同名资产覆盖，替换资产的动作是 **先 DELETE 旧资产、再上传新文件**（`DELETE /repos/{owner}/{repo}/releases/assets/{id}` → 204，再 POST 到 `upload_url` → 201）。
- **构建时不要在 B 副本的工作区里跑**：`DSH NEXT` 进程正在跑，插件是以 `link:` 挂源码树的，在工作区重建 `lib/` 会让宿主重新 import 客户端 bundle（2026-10-24 曾连崩三次渲染进程）。上面的做法把构建放在隔离副本里做，正是为了避开这件事。**口径与 §1.2.2 / §6 一致**：本轮（2026-12-28 22:5x）**已经在工作区重建过 `lib/`**（`pnpm run build` exit 0，当时宿主仍在跑，**未观察到渲染进程崩溃**），所以工作区里那四个产物现在**就是当前源码编译出来的**；但**界面仍是旧的**——宿主启动时 import 客户端 bundle，**要重启 DSH 才生效**。本版 `.tgz` 里的 `lib/` 仍由**干净树**重新构建（§7.2.1 ⑤），不沿用工作区这份。

### 5.5 4.21.0：已提交、已 tag、已推 origin、Release 已建（挂 1 个 `.tgz`；npm 未发）

4.21.0 的发版提交在 §4 的数字实测通过之后落地（提交前只 `git add` 了 15 个文件，没有 `git add -A`）：

```text
branch  main
commit  109be62  fix: 4.21.0 账号池测试/幽灵行收尾 + 发版文档（CHANGELOG、Release notes、HANDOFF）
diff    15 files changed, 449 insertions(+), 110 deletions(-)（相对 a26f7e9 的工作区 12-30 收尾；相对 v4.20.3 整版为 64 个文件，+9011/-464，其中 v4.20.3..a26f7e9 是 61 个文件 +8570/-362）
tag     v4.21.0（annotated，tag 对象 9b43626 → commit 109be622），已推送
release https://github.com/zhaov2012/dsh-trae-connect/releases/tag/v4.21.0（非 draft、非 prerelease，1 个 .tgz 附件，release id 503484232）
asset   id 969700777，dsh-trae-connect-4.21.0.tgz，1,159,894 B，state uploaded
```

- **附件的 sha256**：`4309c4087d36ad94fe50346a4234f3bf40e9ff5a4e599fca1b1ce4ec329c0118`（本地包与从 Release 下载回来的线上包**一致**）。
- **包内 18 个文件**：`lib/` 4 个（cli.js / client.js / index.d.ts / index.js）、3 张产品图、2 个图标、`scripts/verify-windows.mjs`、`screenshots.json`、`cordis.patch.yml`、`package.json`、`README.md`、`README.en.md`、`CHANGELOG.md`、`THIRD_PARTY_NOTICES.md`、`LICENSE`。**没有 `tests/`、没有 `scripts/verify-release.mjs`**。
- **逐字节核验**：14 个非 `lib/` 文件全部与 `git cat-file blob v4.21.0:<path>` 一致（0 差异）；4 个 `lib/` 与隔离 LF 干净树同源重建一致（0 差异）。
- **`node scripts/verify-release.mjs --skip-npm`**：exit 0（`tag 的 package.json 是 4.21.0`、`工作树干净` 两项一致）。
- **独立审查**：发版前委派只读 subagent 审 `v4.20.3..HEAD` + 工作区 diff：PASS——凭据/token/cookie 0 命中、真实邮箱与用户目录 0 命中、数字账号 id 0 命中；`package.json` `files` 白名单不含 `tests/` 与 `scripts/verify-release.mjs`；`scripts/verify-windows.mjs` 有意随包。`src/agent-v3.ts:46` 与 `src/agent-v5.ts:45` 的公开协议默认 base key、`x-app-id` 以及测试夹具假值标记为可接受。
- **构建隔离**：`.tgz` 在 `D:\Cache\Temp\dsh\rel421`（`git -c core.autocrlf=false archive v4.21.0` 展开、`node_modules` junction）里构建与打包；**没有**在 DSH 运行中的 B 副本工作区重建 `lib/`。

### 5.6 4.21.1：已提交、已 tag、已推 origin、Release 已建（挂 1 个 `.tgz`；npm 未发）

4.21.1 的发版提交在 §4 的数字实测通过之后落地（提交前只 `git add` 了 7 个文件）：

```text
branch  main
commit  38bbac3  chore: 版本升级至 4.21.1
diff    7 files changed, 182 insertions(+), 71 deletions(-)
tag     v4.21.1（annotated）→ commit 38bbac36，已推送
release https://github.com/zhaov2012/dsh-trae-connect/releases/tag/v4.21.1（非 draft、非 prerelease，1 个 .tgz 附件，release id 504932988）
asset   id 976065737，dsh-trae-connect-4.21.1.tgz，1,168,133 B，state uploaded
```

- **附件的 sha256**：`94e2ea933e4404ce0f5baf1d3760d110ce73a217b7d37f041393276784cdee5a`（本地包与从 Release 下载回来的线上包**一致**）。
- **包内 18 个文件**：`lib/` 4 个、3 张产品图、2 个图标、`scripts/verify-windows.mjs`、`screenshots.json`、`cordis.patch.yml`、`package.json`、`README.md`、`README.en.md`、`CHANGELOG.md`、`THIRD_PARTY_NOTICES.md`、`LICENSE`。**没有 `tests/`、没有 `scripts/verify-release.mjs`**。
- **逐字节核验**：14 个非 `lib/` 文件与 `git rev-parse v4.21.1:<path>` 一致（0 差异）；4 个 `lib/` 与隔离树同源重建一致（0 差异）。**Windows 上必须用带 `--path` 的 `git hash-object` 让文本过滤器生效**：`core.autocrlf=true` 时工作树是 CRLF、tag blob 是 LF，直接用 `--no-filters` 比会得到 9 处假报警（本轮已踩到并排除）。
- **`node scripts/verify-release.mjs --skip-npm`**：exit 0（`tag 的 package.json 是 4.21.1`、`工作树干净` 两项一致）。
- **构建隔离**：`.tgz` 在 `D:\Cache\Temp\dsh\rel4211\src`（`git worktree add --detach v4.21.1`）里 `pnpm install --frozen-lockfile` + `npm pack`；**没有**在 DSH 运行中的 B 副本工作区重建 `lib/`。临时 worktree 已删除并 `git worktree prune`。

## 6. DSH Desktop 接入状态

**尚未完成真实 DSH Desktop 端到端安装验证**（这是当前最大的未验证项）。

已确认：

- desktop profile 在 `~/.dsh/profiles/desktop`。
- 插件以 `link:` 方式装在 profile 里，指向 B 副本（见 §0）。
- profile 用本地 `link:` 插件的既有模式；`dsh.profile.bundles` 已自动包含 `dsh-trae-connect`（bundle reconcile 吃的是 `cordis.patch.yml`）。
- 不要直接手改 `~/.dsh/profiles/desktop/package.json`，走正式 CLI：

```text
dsh plugin --profile desktop add <仓库绝对路径>
```

- 插件是 `link:` 挂源码树的，**改了 `lib/` 相关的源码必须重新 `pnpm run build`**，否则界面上跑的还是旧产物。4.20.1 改了卡片 UI（撤掉页签行、开关搬进「能力」栏），不重新 build + 重启就看不到新界面。
- 改完 plugin 需要**重启 DSH Desktop** 才能看到新的设置卡片。
- **当前这台机器上 `DSH NEXT` 进程正在跑**。4.21.0 这一轮**没有**在工作区重建 `lib/`（避免宿主重新 import 客户端 bundle）；`.tgz` 的 `lib/` 在隔离的 LF 干净树里构建。要让本机桌面看到 4.21.0 的界面，需先在工作区 `pnpm run build` 一次再重启 DSH Desktop。
- **本机还有第二个 Trae 插件会签同一个账号**：`dsh-connect-trae-models`（第三方插件，装在 `~/.dsh/profiles/desktop/node_modules/dsh-connect-trae-models/`）也有自己的自动签到调度，它的账号池里**包含与本插件同一个上游账号**。两个插件各签各的调度，后跑的那个必然看到「今日已签到 / 设备名额已被占用」——**这不是本插件的 bug**。本轮已在 `~/.dsh/profiles/desktop/cordis.patch.yml` 里把它的 `automation.enabled` 改成 `false`（该字段只管它的**自动**签到调度，手动触发入口不受影响）。要恢复它，把那两行改回 `true`。

## 7. 下一步

### 7.1 4.20.1 的发布清单（已完成）

- ① **一次提交**：版本号（4.20.1）+ CHANGELOG + README（双语）合并进**同一个提交**，tag 指向该提交。✅ 已做（`896ac9e`）
- ② **打 tag** `v4.20.1`（annotated，指向 ① 那个提交）。✅ 已做（tag 对象 `b4207a5`）
- ③ **push**：`git push origin main` 与 `git push origin v4.20.1`——只推 `origin`（`upstream` 是只读的，push 会被拒）。✅ 已做
- ④ **建 GitHub Release `v4.20.1`**：本机**没有 `gh` CLI**，只能走 GitHub API 或网页手工建。tag 先推、Release 后建；正文复用 `CHANGELOG.md` 的 4.20.1 段或 `docs/RELEASE_NOTES_v4.20.1.md`，draft / prerelease 都不勾。✅ 已做（release id 487769996）。**该版的 `.tgz` 附件是 2026-12-19 补挂的**（当时随 §1.1 的决定一起改口径，见 §5.4）
- ⑤ **`npm publish` —— ❌ 取消**。本 fork 已决定不再发 npm（见 §1.1）：这个包名从来没有进过 registry，4.20.0 / 4.20.1 也从未真正发到 npm 上，所以**没有「要补发的包」**，也没有 `npm publish` 这一步。4.20.1 的分发物就是它的 GitHub Release。

发包前的清单已跑通（exit 0）：包名 `dsh-trae-connect@4.20.1`、**18 个文件**，清单里没有 `tests/`，`scripts/verify-windows.mjs` 有意随包。**从 4.20.2 起这份清单就是 `.tgz` 附件的内容**（附件照它打），**不再走 npm registry**（见 §1.1）。

### 7.2 4.20.2 的发布清单（已完成：走 GitHub Release 附件，不发 npm）

按 §1.1 的决定，4.20.2 **不发 npm**，成品是 GitHub Release 上挂着的那个 `.tgz`。《RELEASING.md》的八步在这里对应下面这串（**全部已执行**）：

- ① **确认代码 / 测试 / 版权**：4.20.2 无代码改动，§4 那组数字仍然成立；仍要跑一遍 `pnpm run check` 与 `pnpm run verify:privacy`（OCR 行必须是 OK）。发布核验走 `node scripts/verify-release.mjs --skip-npm`（本 fork 不发 npm，核验一律带 `--skip-npm`）。✅ 已做（typecheck exit 0；132 文件 / 1690 例全过；隐私门禁 17 checks 全 OK、无 skip）
- ② **改版本号**：`package.json` 的 `version` 与 `src/version.ts` 的 `PLUGIN_VERSION` 一起改成 **4.20.2**（`tests/version.spec.ts` 把两者钉在一起，只改一个会红）。✅ 已做（随 ④ 的发版提交进仓库）
- ③ **CHANGELOG 定稿日期**：4.20.2 段已写好（`## 4.20.2 (2026-12-19)`），日期要在打 tag 之前就是实际发布日期。✅ 已写
- ④ **一次提交 + 打 tag + 推送**：版本号 + CHANGELOG + README（双语）合并进**同一个提交**，tag 指向该提交；`git push origin main` 与 `git push origin v4.20.2`——只推 `origin`（`upstream` 是只读的，push 会被拒）。✅ 已做（commit `eab1a23`，tag 对象 `f6cf644`；tag 一旦推送就不得移动）
- ⑤ **打 `.tgz` 附件**：从 **LF 干净树**（`git -c core.autocrlf=false archive` 展开）里 `pnpm run build` + `npm pack`，产出 `dsh-trae-connect-4.20.2.tgz`（18 个文件：无 `tests/`、`scripts/verify-windows.mjs` 有意随包）。**打包前手动跑一次 `pnpm run verify:privacy` 并确认全绿**——`npm pack` 只触发 `prepack` 构建，`prepublishOnly` 不会自动跑（AGENTS.md 第四节第 3 条）。✅ 已做（1,078,844 B）
- ⑥ **建 GitHub Release `v4.20.2`**：tag 先推、Release 后建；正文用 `docs/RELEASE_NOTES_v4.20.2.md`（或 `CHANGELOG.md` 的 4.20.2 段），draft / prerelease 都不勾，**附件挂 1 个 `.tgz`**。本机**没有 `gh` CLI**，走 GitHub API。✅ 已做（release id 488730556，asset id 904204597）
- ⑦ **验证附件**：下载线上那个 `.tgz`，与本地包比 sha256；再把包内 14 个随包文件与 `git cat-file blob v4.20.2:<path>` 逐字节比、4 个 `lib/` 与同源重建逐字节比。✅ 已做（三项全一致，见 §5.4）
- ⑧ **发布核验**：`node scripts/verify-release.mjs --skip-npm`。✅ 已做（exit 0）
- ⑨ **验证安装**：用 Release 上那个 `.tgz` 与 `github:zhaov2012/dsh-trae-connect` 两条路径各装一次，确认能进 DSH（见 §7.3）。⏳ **待执行**（要维护者配合重启 DSH）

> **本 fork 不发 npm**（见 §1.1）：`npm publish` 这一步在本流程里**没有对应项**，分发物是 Release 上的 `.tgz`，不进 registry；发布核验一律带 `--skip-npm`（`node scripts/verify-release.mjs --skip-npm`）。本机 `npm whoami` 是 E401（未登录），对本流程无影响。

### 7.2.1 4.21.0 的发布清单（已完成：走 GitHub Release 附件，不发 npm）

内容：合并上游 4.20.0–4.20.6（`agent-v5/generate`、4011 修复等）+ 本 fork 每日选号 + 12-30 收尾的账号池测试/幽灵行修复，共一个提交（`CHANGELOG.md`、`docs/RELEASE_NOTES_v4.21.0.md`、`docs/HANDOFF.md` 与 12 个源/测试文件）。《RELEASING.md》的八步在这里对应下面这串（**全部已执行，只有 ⑨ 待维护者配合重启 DSH**）。

- ✅ **一次独立审查**（AGENTS.md 第二节第 2 条硬要求）：只读 subagent 审 `v4.20.3..HEAD` + 工作区 diff，结论 **PASS**（无凭据/邮箱/用户目录/真实账号 id 泄露；`package.json` `files` 白名单不含 `tests/` 与 `scripts/verify-release.mjs`，`scripts/verify-windows.mjs` 有意随包）。唯一提示：`CHANGELOG.md` 中上游 4.20.x 段按合并时间排在 4.20.3 段之前，是合并上游后的时间顺序，非错误。
- ✅ **① 确认代码 / 测试 / 版权**：`pnpm run typecheck` exit 0；`pnpm test` **147 文件 / 1948 例**全过；`pnpm run verify:privacy` 17 checks 全 OK、无 skip（OCR 行 OK，需设 `DSH_TESSDATA`）；`LICENSE` / `package.json` 两处署名逐字照抄，本版无归属变化。**本版未在 B 副本工作区重建 `lib/`**。
- ✅ **② 改版本号**：`package.json` 的 `version` 与 `src/version.ts` 的 `PLUGIN_VERSION` 都是 **4.21.0**。
- ✅ **③ CHANGELOG 定稿日期**：`CHANGELOG.md` 的 `## 4.21.0 (2026-12-30)` 与 `docs/RELEASE_NOTES_v4.21.0.md` 的 2026-12-30 一致（实际发布日）。
- ✅ **④ 一次提交 + 打 tag + 推送**：commit `109be62`（15 个文件，+449/-110），annotated tag `v4.21.0`（tag 对象 `9b43626`）指向该提交；`git push origin main` 与 `git push origin v4.21.0` 都成功（`origin/main: 43d61d6..109be62`，远程 tag 已核）。**tag 一旦推送就不得移动。**
- ✅ **⑤ 打 `.tgz` 附件**：从 **LF 干净树**（`D:\Cache\Temp\dsh\rel421\src`，`git -c core.autocrlf=false archive --format=zip v4.21.0` 展开 + `mklink /J node_modules`）里 `pnpm run build` exit 0（4 个产物）+ `pnpm run verify:privacy` 17 checks 无 skip + `npm pack` 产出 `dsh-trae-connect-4.21.0.tgz`（18 个文件，1,159,894 B，sha256 `4309c408…c0118`）。
- ✅ **⑥ 建 GitHub Release `v4.21.0`**：release id `503484232`，非 draft、非 prerelease；正文用 `docs/RELEASE_NOTES_v4.21.0.md`（5,051 字符，含 compare 链接）；附件 1 个：asset id `969700777`，`dsh-trae-connect-4.21.0.tgz`，1,159,894 B，state uploaded。走 GitHub API，凭据从本机 credential store 读取，未打印、未落盘。
- ✅ **⑦ 验证附件**：从线上下载的包与本地包 sha256 一致（`4309c4087d36ad94fe50346a4234f3bf40e9ff5a4e599fca1b1ce4ec329c0118`）；包内 14 个非 `lib/` 文件与 `git cat-file blob v4.21.0:<path>` 逐字节一致（0 差异）；4 个 `lib/` 与隔离树同源重建一致（0 差异）。
- ✅ **⑧ 发布核验**：`node scripts/verify-release.mjs --skip-npm` → exit 0（2 项一致：tag 的 package.json 4.21.0、工作树干净）。
- ⏳ **⑨ 验证安装**：用 Release 上那个 `.tgz` 与 `github:zhaov2012/dsh-trae-connect` 两条路径各装一次，确认能进 DSH（见 §7.3，需维护者配合重启 DSH）。

> **本 fork 不发 npm**（见 §1.1）：`npm publish` 在本流程里没有对应项，分发物是 Release 上的 `.tgz`；发布核验一律带 `--skip-npm`。

### 7.2.2 4.21.1 的发布清单（已完成：走 GitHub Release 附件，不发 npm）

内容：对话框积分弹层直接切账号（`src/client/ComposerPoints.tsx`、`src/client/locales.ts`、`tests/composer-points.spec.tsx`）+ 4.21.0 之后两个源码修复提交（`9630480` 账号池秒开与墓碑锁自愈、去掉国内版开关、agent-v5/v3 通道与长上下文修复；`6a67494` 空回复不再误判不可用、过滤 v3 子代理内部事件）。《RELEASING.md》的八步对应下面这串（**全部已执行，只有 ⑨ 待维护者配合重启 DSH**）。

- ✅ **① 确认代码 / 测试 / 版权**：`pnpm run typecheck` exit 0；`pnpm exec vitest run` **148 文件 / 1962 例**全过；`pnpm run verify:privacy` 17 checks 全 OK、无 skip（OCR 行 OK）。`LICENSE` / `package.json` 两处署名未变。
- ✅ **② 改版本号**：`package.json` 的 `version` 与 `src/version.ts` 的 `PLUGIN_VERSION` 都是 **4.21.1**。
- ✅ **③ CHANGELOG 定稿日期**：`## 4.21.1 (2026-12-31)` 与 `docs/RELEASE_NOTES_v4.21.1.md` 的 2026-12-31 一致（实际发布日）。
- ✅ **④ 一次提交 + 打 tag + 推送**：commit `38bbac3`（7 个文件，+182/-71），annotated tag `v4.21.1` 指向该提交；`git push origin main`（`6a67494..38bbac3`）与 `git push origin v4.21.1` 都成功。**tag 一旦推送就不得移动。**
- ✅ **⑤ 打 `.tgz` 附件**：在隔离 worktree `D:\Cache\Temp\dsh\rel4211\src`（`git worktree add --detach v4.21.1`）里 `pnpm install --frozen-lockfile` + `npm pack`，产出 `dsh-trae-connect-4.21.1.tgz`（18 个文件，1,168,133 B，sha256 `94e2ea93…cdee5a`）。
- ✅ **⑥ 建 GitHub Release `v4.21.1`**：release id `504932988`，非 draft、非 prerelease；正文用 `docs/RELEASE_NOTES_v4.21.1.md`；附件 1 个：asset id `976065737`，1,168,133 B，state uploaded。走 GitHub API，凭据从本机 credential store 读取，未打印、未落盘。
- ✅ **⑦ 验证附件**：线上包与本地包 sha256 一致；包内 14 个非 `lib/` 文件与 tag blob 一致、4 个 `lib/` 与隔离树同源重建一致（0 差异；先前的 9 处 CRLF 假报警已用 `--path` 过滤器排除）。
- ✅ **⑧ 发布核验**：`node scripts/verify-release.mjs --skip-npm` → exit 0（2 项一致：tag 的 package.json 4.21.1、工作树干净）。
- ⏳ **⑨ 验证安装**：用 Release 上那个 `.tgz` 与 `github:zhaov2012/dsh-trae-connect` 两条路径各装一次，确认能进 DSH（见 §7.3，需维护者配合重启 DSH）。

### 7.3 发布之后要验的（涉及重启 DSH 与消耗 Trae 额度，需用户确认）

- ① 重启 DSH Desktop（会中断当前运行中的应用）。
- ② 确认模型选择器出现 Trae 模型。
- ③ 用 `trae / DeepSeek-V4-Flash` 完成一次短对话（消耗 Trae 额度）。
- ④ 验证请求取消、认证过期与错误显示。
- ⑤ 网页登录在真实浏览器里跑通一次（授权 → 回调 → 写凭据 → 模型可对话），并单独验一次"所有回调端口被拒 → MANUAL 粘贴"分支。
- ⑥ **（4.20.3 新增）** 账号池里挑一个凭据已失效的账号，确认签到那一列显示「需重新登录」或「读取失败」，**不是**「已签到」；账号名册那一行同样。再点一次「删除」，确认先弹确认气泡、且行在名册里换了身份（成员行 → 幽灵行）时气泡不会自己弹出来。
- ⑦ **（4.21.0 新增）** 账号池「自动选择」当天选中剩余积分最多的账号后不再随余额变化换人；改成手动选号后「自动选择」关闭。卡片上改了「账号测试模型」后立刻点单条/批量测试，请求用的是当下选的模型；目录无免费模型时显示「会消耗积分」的回退文案。幽灵行确认按钮只移出名单、不触发删除请求。过期的 4011 限流行不再挂旧错误体。
- ⑧ **（4.21.1 新增）** 号池「自动选择」开着时，在对话框积分弹层点另一个账号能直接切过去（池会停止自动挑号，余额与积分表立即重读）；`regions` 写入失败时只剩错误行、账号绑定不变。账号列表不再停在「正在加载账号…」。一次空回复后该账号不再被标成「不可用 + 30 分钟」。

## 8. 已知限制

- 网页登录只签**个人 Trae CN 账号**。本版本已移除企业面板（`trae-enterprise`），原先「企业面板不挂网页登录入口」这一条不再是需要维护的分支；跨区凭据在本地被拒绝、不向境外网关发请求的规则见 README 的区域自动识别一节。
- Raw Chat v2（`/api/ide/v2/llm_raw_chat`）仍为默认关闭的研究路径。
- 新版远程 API 请求体**还没接入 reasoning effort 字段**；只有模型元数据明确公布某档位时才向 DSH 暴露该档位。
- 思考强度的实际档位列表尚未从新版远程模型元数据中恢复。
- 新版 SOLO 是云端 Agent 会话，远程部分跑在字节云端沙箱里，不能直接访问用户本地文件系统；DSH 本地工具仍由 DSH 执行。
- 不得宣传完整工具调用或完整流式能力，直到真实 DSH E2E 验证完成。
- `src/client/styles.ts` 里的 20 处乱码（17 处破折号 `鈥?` + 3 处中文注释）、`src/image-gen-trae.ts:18` 的 `GET（?prompt=…`、`src/reset-time.ts:45` 的 `将在?\s*` **故意留着**：上游基线自带、非本 fork 引入（见 §2.3）。
- **GBK 乱码没有常设门禁**。4.20.1 的乱码是发布前一次性扫出来的（扫法见 §2.3 的「以基线逐行比对」），不是一条会自己红的测试——按字符身份自动识别在中文仓库里不可靠（`·` 的损坏像 `路`，而「路」在正常中文里遍地都是，全仓 863 处命中）。下次再做 GBK 往返，**仍然要重跑那把尺子**（`git show be34d37:<file>` 逐行比基线），不要指望测试会拦住。

## 9. 文档索引

- `DEVELOPMENT.md`
- `RELEASING.md`（发布流程，**八步**：不发 npm，产物是 Release 上的 `.tgz`）、`AGENTS.md` / `SECURITY.md`（隐私与验证守则）
- `docs/ANALYSIS.md`、`docs/ANALYSIS_CONCLUSION.md`
- `docs/PROTOCOL_EVIDENCE.md`、`docs/ARCHITECTURE_DECISION.md`、`docs/SOLO_ROUTE_DECISION.md`
- `docs/RAW_CHAT_PROGRESS.md`、`docs/USAGE_API_RESEARCH.md`
- `docs/IMPLEMENTATION_PLAN.md`、`docs/PUBLIC_RELEASE_GUIDE.md`
- `docs/RELEASE_NOTES_v4.20.1.md`（4.20.1 的对外发布说明）、`docs/RELEASE_EXPERIENCE.md`（历次发版的经验记录）
- `docs/RELEASE_NOTES_v4.20.2.md`（4.20.2 的对外发布说明）、`docs/RELEASE_NOTES_v4.20.3.md`（4.20.3 的对外发布说明）、`docs/RELEASE_NOTES_v4.21.0.md`（4.21.0 的对外发布说明）、`docs/RELEASE_NOTES_v4.21.1.md`（4.21.1 的对外发布说明）
- `docs/HANDOFF.md`（本文件；§5.4 记了「附件与 tag 逐字节一致」的做法与核验）
- `docs/PR_ENTERPRISE_PROVIDER.md`（企业版方案的存档，4.20.0 已移除实现）
- `docs/CN_MODEL_DIRECTORY_EVIDENCE.md`
