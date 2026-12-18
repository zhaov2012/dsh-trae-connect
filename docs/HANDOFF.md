# dsh-trae-connect 开发交接

> 本文件描述**当前工作副本**的真实状态。凡是写"已通过"的验证，都是本文件最后一次更新时在本副本上实际跑出来的数字。
> 上一版停留在"18 个测试文件 / 54 个测试"的远古状态，与仓库现状完全脱节，已按实测重写。

## 0. 仓库在哪（先看这条）

本机存在**两份** dsh-trae-connect 副本，内容曾长期分叉：

| | 路径 | 角色 |
| --- | --- | --- |
| **B（唯一交付源）** | `C:\Users\<user>\OneDrive - <onedrive>\文档\deepseek-harness\default-workspace\trae-web-login-probe\dsh-connect-trae` | 上游 clone：branch `main`，458 个 commit。发布时 remote 调整为两条：`origin = https://github.com/zhaov2012/dsh-trae-connect.git`（本 fork 的发布仓库，日常提交推这里）、`upstream = https://github.com/dingminhua/dsh-connect-trae.git`（上游对照，只用来查上游提交，不在上面推送）。**桌面 profile 的 `link:` 指向这里**（`~/.dsh/profiles/desktop/package.json` → `dependencies["dsh-trae-connect"]`）。 |
| A（旧工作副本） | `C:\Users\<user>\dsh-trae-connect` | 个人 fork 快照：branch `master`，**只有 1 个 commit** `d744723`，**无 remote**。 |

2026-12-18 已把 A 工作区的 CN-only 改造同步进 B（见 §4）。**今后所有改动只在 B 上做**；A 已不再推进，可视为待清理的历史副本（是否删除由维护者决定，不要擅自删）。

同步时的例外（有意为之，别"顺手改回去"）：

- `package.json` / `LICENSE` 先整体排除，随后只把 **fork 身份字段**搬过去：`description`、`author`（fork 作者）、`contributors`（fork 作者 + 上游作者）、`copyright`（fork 署名 + 上游原始署名）、`repository` / `homepage` / `bugs`（指向本 fork 的仓库）。
- **上游署名必须保留**：`LICENSE` 与 `package.json` 里的上游作者署名是 AGENTS.md 点名要留的东西，隐私门禁 `LICENSE keeps the required attribution` / `package.json keeps the required attribution` 会验它。
- ⚠️ 上游作者的**大写真名在哈希黑名单里**（它就是当初泄露过的那个 Trae 账号名）。它只允许出现在 `LICENSE` / `package.json` / `README.md` / `README.en.md` 四个豁免文件里，**本文件不能复述**——`tests/privacy.spec.ts` 会在扫描 `docs/` 时当场拦下。所以这里一律写"上游作者"，不写名字。

## 1. 当前状态

版本 `4.20.0`，只服务**国内版（CN）**。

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

## 2. 4.20.0 做了三件事

### 2.1 网页登录（Features）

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

### 2.2 命令行登录（Features）

`dsh-trae-connect login | status | doctor | logout`，与卡片共用同一个 manager（卡片与 CLI 不各写一套回调服务器）。退出码 0/1/2。**CLI 不做刷新**。

### 2.3 只留国内版 + 改名（Breaking Changes）

- `trae-enterprise` 与 `trae-global` 两条整条移除：`TRAE_PANELS` 现在是 `['cn']`（`src/region.ts:105-108`），`src/client/TraeAccountPanel.tsx` 里 `credentialRegionIsAi` 分支已全部删净（`git grep credentialRegionIsAi` 现在**零命中**）。
- 插件改名：`dsh-connect-trae` → `dsh-trae-connect`（`package.json` 的 `name`/`bin`/`icon`、`icons/dsh-trae-connect-{64,128}.png`）。
- 企业提示块随之移除：租户余额本就设计上不可读，而本版本没有面板服务租户，`creditsUnavailable` 不再可能被设置。

## 3. 验证状态（本文件更新时的实测）

在 B 副本上实际跑过：

```text
pnpm run typecheck          → exit 0（tsc -p tsconfig.json && tsc -p tsconfig.client.json）
pnpm test                   → exit 0，Test Files 132 passed (132)，Tests 1690 passed (1690)，50.82s
pnpm run build              → exit 0，Build complete ~9.3s
                              lib/client.js    598.96 kB │ gzip 169.23 kB
                              lib/index.js     621.46 kB │ gzip 200.69 kB
                              lib/index.d.ts   248.48 kB │ gzip  81.41 kB
                              lib/cli.js       121.56 kB │ gzip  38.12 kB
pnpm run verify:privacy     → exit 0，privacy verification passed (17 checks, no skips)
```

- 网页登录专项：`pnpm vitest run tests/web-login.spec.ts tests/web-login-route.spec.ts tests/web-status.spec.ts` → 3 files / 87 tests passed。
- `verify:privacy` 的 **OCR 那一行必须是 OK**，出现 SKIP 说明后端没起来，在 `DSH_STRICT_PRIVACY=1` 或 `npm publish` 流程里会被判失败。
- **CI 不能替代本地门禁**：CI 跑 ubuntu 与 windows 两条线，Windows 的路径分隔符与文件系统行为都栽过；而图片只能靠 OCR 校验（会漏全角、插空格、低对比度），**新增或替换 `docs/assets/` 下的图必须自己打开看一眼实际像素**。
- 本机**没有 playwright**，做不了真实浏览器 E2E。

## 4. Git 状态

4.20.0 的发版提交是在 §3 的数字全部实测通过之后才落地的（提交前工作区已 `git add -A`）：

```text
branch  main
remote  origin   https://github.com/zhaov2012/dsh-trae-connect.git
        upstream https://github.com/dingminhua/dsh-connect-trae.git
commit  edeba4e  feat: 网页登录 + 命令行登录 + 只留国内版 + 改名 dsh-trae-connect（#105 #41 #11 #113）
diff    147 files changed, 5419 insertions(+), 3007 deletions(-)
tag     v4.20.0（annotated，tag 对象 8a3d0fb → commit edeba4ee），已推送
release https://github.com/zhaov2012/dsh-trae-connect/releases/tag/v4.20.0（非 draft、非 prerelease、0 附件）
```

仓库级 git 身份已改成 `abner` / `abner@users.noreply.github.com`（原为上游作者的本机身份）——发版提交要归属 fork 属主。

发版走的是《RELEASING.md》的九步：版本号 + CHANGELOG + README 合并进**同一个提交**，tag `v4.20.0` 指向该提交，tag 推送后不得移动，Release 在 tag 之后创建。

**`npm publish` 交回维护者本人**：`npm whoami` 在本机是 E401（未登录），且 AGENTS.md 规定 `npm login` / `npm publish` 由维护者跑（2FA 授权窗口很短，转述链路赶不上）。AI 负责跑检查、改版本号、写 CHANGELOG、commit、打 tag、push、建 Release。

发版前 `npm publish --dry-run` 已跑通（exit 0）：包名 `dsh-trae-connect`、版本 `4.20.0`、**18 个文件**、`dsh-trae-connect-4.20.0.tgz`、1.1 MB / 解包 2.7 MB、shasum `88f0eb0de0fb263df33ed6b4ece041b8ab10477a`。清单里没有 `tests/`，`scripts/verify-windows.mjs` 有意随包。**包名 `dsh-trae-connect` 在 npm 上尚不存在（E404），发布后用 `npm view dsh-trae-connect versions` 确认，不要拿 tarball 能否下载当判据。**

发布后核验：`node scripts/verify-release.mjs`（不带 `--skip-npm`）会下载线上包与 tag 逐文件比对。当前 `node scripts/verify-release.mjs --skip-npm` 已通过：「tag 的 package.json 是 4.20.0：v4.20.0 -> edeba4ee」「工作树干净」。

同步 A → B 时搬过去的 CN-only 改造（2026-12-18）：

- 覆盖 70 个文件（`src/**` + `tests/**` + `tools/**` + README/CHANGELOG + 2 张产品图）。
- 新增 `tests/cn-only.spec.ts`（15 例）、`tests/cn-provider.spec.ts`。
- 删除 `tests/card-enterprise-panel.spec.tsx`、`tests/enterprise-provider.spec.ts`。

## 5. DSH Desktop 接入状态

**尚未完成真实 DSH Desktop 端到端安装验证**（这是当前最大的未验证项）。

已确认：

- desktop profile 在 `~/.dsh/profiles/desktop`。
- 插件以 `link:` 方式装在 profile 里，指向 B 副本（见 §0）。
- profile 用本地 `link:` 插件的既有模式；`dsh.profile.bundles` 已自动包含 `dsh-trae-connect`（bundle reconcile 吃的是 `cordis.patch.yml`）。
- 不要直接手改 `~/.dsh/profiles/desktop/package.json`，走正式 CLI：

```text
dsh plugin --profile desktop add <仓库绝对路径>
```

- 插件是 `link:` 挂源码树的，**改了 `lib/` 相关的源码必须重新 `pnpm run build`**，否则界面上跑的还是旧产物。
- 改完 plugin 需要**重启 DSH Desktop** 才能看到新的设置卡片。

## 6. 下一步（待用户确认，涉及重启 DSH 与消耗 Trae 额度）

- ① **维护者跑 `npm publish`**（本机未登录 npm，AI 不代跑）：`npm publish` → 然后 `npm view dsh-trae-connect versions` 确认 4.20.0 出现 → `node scripts/verify-release.mjs` 做线上包与 tag 的逐文件比对。
- ② 重启 DSH Desktop（会中断当前运行中的应用）。
- ③ 确认模型选择器出现 Trae 模型。
- ④ 用 `trae / DeepSeek-V4-Flash` 完成一次短对话（消耗 Trae 额度）。
- ⑤ 验证请求取消、认证过期与错误显示。
- ⑥ 网页登录在真实浏览器里跑通一次（授权 → 回调 → 写凭据 → 模型可对话），并单独验一次"所有回调端口被拒 → MANUAL 粘贴"分支。

## 7. 已知限制

- 网页登录只签**个人 Trae CN 账号**。本版本已移除企业面板（`trae-enterprise`），原先「企业面板不挂网页登录入口」这一条不再是需要维护的分支；跨区凭据在本地被拒绝、不向境外网关发请求的规则见 README 的区域自动识别一节。
- Raw Chat v2（`/api/ide/v2/llm_raw_chat`）仍为默认关闭的研究路径。
- 新版远程 API 请求体**还没接入 reasoning effort 字段**；只有模型元数据明确公布某档位时才向 DSH 暴露该档位。
- 思考强度的实际档位列表尚未从新版远程模型元数据中恢复。
- 新版 SOLO 是云端 Agent 会话，远程部分跑在字节云端沙箱里，不能直接访问用户本地文件系统；DSH 本地工具仍由 DSH 执行。
- 不得宣传完整工具调用或完整流式能力，直到真实 DSH E2E 验证完成。

## 8. 文档索引

- `DEVELOPMENT.md`
- `docs/ANALYSIS.md`、`docs/ANALYSIS_CONCLUSION.md`
- `docs/PROTOCOL_EVIDENCE.md`、`docs/ARCHITECTURE_DECISION.md`、`docs/SOLO_ROUTE_DECISION.md`
- `docs/RAW_CHAT_PROGRESS.md`、`docs/USAGE_API_RESEARCH.md`
- `docs/IMPLEMENTATION_PLAN.md`、`docs/PUBLIC_RELEASE_GUIDE.md`
- `docs/PR_ENTERPRISE_PROVIDER.md`（企业版方案的存档，4.20.0 已移除实现）
- `docs/CN_MODEL_DIRECTORY_EVIDENCE.md`
