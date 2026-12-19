# 发布流程（Release Flow）

> 本文档是 `dsh-trae-connect` 的**唯一权威发布流程**。发布前请通读一遍。
>
> **本 fork 不发布到 npm registry。** 包名 `dsh-trae-connect` 从未在 registry 上存在过
> （`npm view dsh-trae-connect versions` → E404），4.20.0 / 4.20.1 也都只停在「本地 tag +
> GitHub Release」这一步。**分发物是 GitHub Release 上挂的 `.tgz` 附件**，用户另有两条装法：
> 从 Git 仓库安装（`dsh plugin --profile desktop add github:zhaov2012/dsh-trae-connect`）、
> 本机 desktop profile 用 `link:` 挂源码树。
>
> 八个步骤：① 确认代码/测试/版权 → ② 改版本号 → ③ CHANGELOG 定稿日期 → ④ 提交 + 打 tag + 推送
> → ⑤ 打包 `.tgz`（`npm pack`） → ⑥ 创建 GitHub Release 并挂 `.tgz` 附件 → ⑦ 验证附件可下载且内容与 tag 一致
> → ⑧ 发布后一致性核验（`verify:release --skip-npm`）。
> **⑤ 之后每一步都别省**：⑦ 决定「发出去的到底是不是这份源码」，⑧ 决定「tag、工作树与分发物还对不对得上」。
>
> 🤖 **由 AI 助手代跑发布时，请先读 [`docs/RELEASE_EXPERIENCE.md`](docs/RELEASE_EXPERIENCE.md) 第 6 节**
> （「给 AI 助手发布时的备忘」）：记录了沙箱如何伪装成环境故障、为什么**不能用 tarball 能否下载**
> 判断发布成败（2.0.5 曾因此差点误报失败）、npm 日志会被自己后续命令冲掉等实操坑。
> **补充（2.4.0 实录）**：凭据类错误（EOTP / 非交互 OTP）可能出现在**上传完成之后**，
> 同样会造成「明明发出去了却被判为失败」。
>
> ⚠️ **那一份备忘与本文档末尾「npm 时代遗留」的几条判据，都是 npm 时代的遗产**：它们建立在
> registry 上（`npm view` 能不能查到、`latest` 翻没翻转）。本 fork 不发 npm，**这些判据在当前
> 流程里没有对应项**——当前流程以 GitHub Release 为准，判据一律回到**第 7 步**：**看 Release 上的
> `.tgz` 附件在不在、名字对不对、内容是不是这份源码**。从那份备忘里要取的只是它的**方法论**：
> 别把「读不到」当成「没发出去」，别把一次报错当成结论。

## 前置条件

- GitHub 仓库与写权限：`https://github.com/zhaov2012/dsh-trae-connect`（默认分支 `main`；上游 `dingminhua/dsh-connect-trae` 只作对照，不在上面发布）。建 Release、上传附件都需要**对这个仓库有写权限**的账号。
- 本机有 `npm` 与 `pnpm`：**只为打包与构建**（`npm pack` / `pnpm run build`）。本 fork 不需要 npm 登录，也不需要 npm 的 2FA——`npm publish` 在本流程里没有对应项。
- 发布前本地能取到 GitHub 凭据（用于建 Release 与上传附件）：

  ```bash
  # 能打印出 username= / password= 即说明凭据可用（凭据本身不要贴进任何文档、issue 或聊天）
  printf 'protocol=https\nhost=github.com\n\n' | git credential fill
  ```

  本机**没有 `gh` CLI**，建 Release 走 GitHub API 或网页手工建。
- 网络：本机已配置代理 `127.0.0.1:7897`（git 与 npm 均已配置；若在其他机器发布，直连即可）。

## 每次发布的完整步骤

### 1. 确认代码、测试与版权

```bash
cd /Users/<user>/DshProject/dsh-trae-connect
pnpm run check              # typecheck + test + build，应全部通过
pnpm run verify:privacy     # 发布物隐私核验，必须 0 失败（见下节）
grep -F "Copyright (c) 2026 LaoDing" LICENSE
```

> 本项目以 MIT 许可证发布，版权归属必须保持为 **一个昵称**；发布前不得把 LICENSE 中的版权主体改成其他账号、别名或第三方名称。

### 1.5 隐私门禁：截图与测试夹具（**发布阻断项**）

> **为什么这一节存在。** v4.10.0 及更早版本把维护者本人的 Trae 账号名（一个真实的
> `用户<n>` 数字账号与 `一个昵称`）以**明文**渲染进了 `docs/assets/*.png`，同一条字符串
> 也躺在生成这些图的 `tools/*-shot.tsx` 夹具里，于是它随 GitHub、市场与**当时的 80 个 npm
> 版本**一起分发。整个测试套件当时是绿的——因为没有任何一条测试把**夹具数据**当作
> **发布物**来看。这不是一次疏忽，是一个缺失的检查，所以现在把它固化成门禁。
>
> 那 80 个 npm 版本是**上游包时代**的历史（本 fork 的包名从未上过 registry），但泄露的成因
> 与今天一模一样：**只要还有一条分发路径，夹具就会变成发布物**。今天那条路径是 GitHub Release
> 上的 `.tgz` 附件。

**规则（新增或修改截图前必须遵守）：**

1. **截图夹具里不允许出现真实身份。** 账号名、账号 id、真实余额、设备号、令牌到期
   时间、真实邮箱、本机用户名，一律用 [`tools/demo-accounts.ts`](tools/demo-accounts.ts)
   导出的常量（`DEMO_NUMERIC_ID` / `DEMO_NICKNAME`），或明确的 `demo-*` 合成名。
2. **形状仍要代表性。** 这些图是用来量版式的：演示名要保持与真实数据相同的长度数量级
   （9 位数字 id、7 字符昵称），否则卡片会按错误的宽度排版，截图就不再是有意义的证据。
3. **余额、积分、时间一律编造。** 不要用「反正只是数字」当理由——余额能定位到具体
   账号，到期时间能定位到具体登录。
4. **打码不算脱敏。** 马赛克/模糊的原文仍可从块状信息中部分还原，且**看上去像已处理**
   最容易让人跳过复核。要么用 `demo-*` 重出图，要么整块**不透明色块**覆盖。
5. **测试夹具同样是发布物。** 任何会被渲染进截图、或会被渲染进 README/CHANGELOG
   的数据，都按发布物对待。

**两道自动检查（分开跑，发布前都要绿）：**

| 检查 | 覆盖 | 怎么跑 | 失败意味着 |
| --- | --- | --- | --- |
| `tests/privacy.spec.ts` | **整个仓库的文本文件**：夹具 `accountName` 字面量、真实标识、个人 home 路径、版权署名 | `pnpm test` | 源码/文档里写回了真实信息 —— 下次出图或提交就会漏 |
| `scripts/verify-privacy.mjs` | 发布用 PNG 的字节流与**渲染文本**、随包文本、版本与 CHANGELOG 一致 | `pnpm run verify:privacy` | 已发出的产物本身有问题 |

> 第二道里的**像素 OCR** 需要 `tesseract.js` **和**一份本地语言包。tesseract.js 默认从
> CDN 拉 traineddata，在代理后面或离线时会失败——而一个失败即跳过的检查比没有检查更糟。
> 所以本地语言包优先，路径通过环境变量给出：
>
> ```powershell
> # PowerShell：目录里需要有 eng.traineddata.gz
> $env:DSH_TESSDATA = "$env:TEMP\tessdata"
> pnpm run verify:privacy
> ```
> ```bash
> DSH_TESSDATA=/path/to/tessdata pnpm run verify:privacy
> ```
>
> **没有语言包时脚本会打印 `SKIP … screenshots are NOT text-verified`**：那不是通过，
> 是缺口。⚠️ **本 fork 不再 `npm publish`，所以这道门禁不会再自动把你挡住**：
> `prepublishOnly`（= `verify:privacy`）**只在 `npm publish` 时触发**，而 `npm pack` 触发的是
> `prepack`（只做构建）——**打包前必须手动跑一次 `pnpm run verify:privacy`**，不能指望它被
> 自动拦住。发布机必须备好语言包。
>
> **CI 也会跑同一道门禁**（`.github/workflows/ci.yml` 的 `Privacy gate` 步骤，ubuntu 与
> windows 各一次）。它在 runner 临时目录里放好语言包，并设 `DSH_STRICT_PRIVACY=1`——
> 拉取失败时是**红**，不是静默的绿。所以「本地忘了跑」不等于它能溜过去。

**发现泄露后的处置（按这个顺序，不要只做第一项）：**

1. 改**夹具**，不要改图片字节——图是产物，夹具是原因；
2. 重出受影响的图，`pnpm run verify:privacy` 全绿；
3. 若字符串进了 `CHANGELOG.md`，一并脱敏（它会随 `.tgz` 附件发给所有下载者）；
4. **历史不重写**（本项目既有决定）：已发布的 tag、fork 与 registry 上的旧版本无法回收
   （registry 那一半是上游 npm 包时代的事），重写只会让它们失去意义。在当版 CHANGELOG 里
   如实记下修了什么；
5. 记住 `一个昵称` 本身是 LICENSE 版权署名，**公开程度不因图片而改变**；新增的泄露是
   「哪个账号属于这个人」这层**关联**。不要因此把版权署名一起删掉。

### 2. 更新版本号

手动改 `package.json` 的 `version` 字段。

> 后续步骤以目标版本号 `X.Y.Z` 指代。

> 本 fork 的版本号有两处：`package.json` 的 `version` 与 `src/version.ts` 的 `PLUGIN_VERSION`
> （`tests/version.spec.ts` 把两者钉在一起，只改一个会红）。

### 3. 更新 CHANGELOG.md 并定稿日期

在 `CHANGELOG.md` 顶部新增一节 `## X.Y.Z (YYYY-MM-DD)`，按 `Features` / `Fixes` / `Docs` 分组记录本次变更。

> ⚠️ **标题里的日期必须在打 tag 之前就填成实际发布日期**，不要留 `## X.Y.Z (unreleased)` 之类的占位——`CHANGELOG.md` 会随 `.tgz` 附件发布，占位标题会原样进入用户可见的发布包。

> 📌 **先看 `docs/PENDING_CHANGELOG.md`。** 上一个版本发布之后积压的变更条目暂存
> 在那里（因为 `CHANGELOG.md` 是随包文件，在已发布的 tag 之后改它会让
> `verify:release` 正确地报「tag 之后改动了发布内容」）。发版时把它的内容并进
> `CHANGELOG.md` 的 `## X.Y.Z` 一节，然后删除该文件。没有这个文件就说明没有积压。


### 4. 提交并打 git tag

**版本号、CHANGELOG 日期定稿、README 必须合并到同一个提交**，tag 指向该提交：

```bash
git add package.json CHANGELOG.md README.md README.en.md
git commit -m "chore: 版本升级至 X.Y.Z"
git tag -a vX.Y.Z -m "vX.Y.Z: <一句话说明>"
git push origin main
git push origin vX.Y.Z
```

> ⚠️ **不要把 CHANGELOG 日期定稿单独再提一个提交**（例如先提交 `版本升级至 X.Y.Z`、再补一个 `CHANGELOG 发布日期定稿`）。那样 tag 会指向一个只改了一行的提交，发布记录与「版本升级」提交脱节，回溯时看不出该版本包含哪些代码变更。正确做法是在提交**之前**就把日期写好，一次提交完成。
>
> 若确实已经漏改：**只要 tag 已推送或附件已发布，就不要再移动 tag**（已发布版本对应的 tag 是不可变的历史锚点），把日期留给下一个版本修正；仅当附件尚未发布、tag 也尚未推送时，才可以用 `git commit --amend` 合并后重新打 tag。

> ⚠️ **tag 必须指向包含本次代码的提交**。若目标 tag 已存在且指向旧提交，需先删除并强制移动，修正后用 `git rev-list -n1 vX.Y.Z` 确认指向当前 HEAD。

### 5. 打包 `.tgz`（本 fork 的分发物）

```bash
npm pack --pack-destination <目录>
```

> 产物名形如 `dsh-trae-connect-X.Y.Z.tgz`。**这个 tgz 就是最终分发物**，第 6 步把它挂到 GitHub Release 上，第 7 步验它。

- **构建是自动的**：`package.json` 的 `prepack` 会先跑 `pnpm run build`，所以 `lib/` 一定是本次构建的产物，而不是工作树里遗留的旧字节。
- **清单由 `files` 限定**：`lib/`、`icons/`、三张产品图（`docs/assets/dsh-connect-trae-{usage-card,sidebar-page,composer-credits}.png`）、`scripts/verify-windows.mjs`、`screenshots.json`、`cordis.patch.yml`、`README.md`、`README.en.md`、`CHANGELOG.md`、`THIRD_PARTY_NOTICES.md`、`LICENSE` —— 共 **18 个文件**（4.20.1 那次实测的清单：里面没有 `tests/`，`scripts/verify-windows.mjs` 有意随包）。`tests/` 和 `node_modules/` 不会进入 `.tgz`。
- **新增产品图时要同步改 `package.json` 的 `files`**——否则图在仓库里、README 也引用了，但 `.tgz` 附件里没有，用户装完看到的是一张破图。

> `scripts/verify-windows.mjs` 是有意随包分发的：README 指引 Windows 用户运行它做真机验证，不随包则用户无法执行该步骤。它是自包含的单文件，只依赖 `lib/` 的导出。
> 注意 `docs/*.md`（含 `WINDOWS_TOKEN_PROBE.md`）**不进包**，因此 README 中引用它们的链接必须用 GitHub 绝对地址，否则在 `.tgz` 附件的 README 里点不开（404）。

**打包前必须手动过一遍隐私门禁**：

```bash
pnpm run verify:privacy     # 必须全绿，OCR 行是 OK 而不是 SKIP
npm pack --dry-run          # 可选：只列清单不产出文件，用来确认没有 tests/ 混进来
```

> ⚠️ **`npm pack` 不会自动跑隐私门禁**：`prepack` 只做构建，`prepublishOnly` 只在 `npm publish` 时触发，而本 fork 不 publish。所以「打包这一步被挡住了」在这里**不成立**——手动跑，跑完再看清单。

> ⚠️ **打包会在工作树里重建 `lib/`。** 若本机 DSH 宿主正以 `link:` 方式挂着这个仓库，运行中的客户端 bundle 会被改写——先关掉宿主再打包，细节见 [`DEVELOPMENT.md`](DEVELOPMENT.md)「危险动作：不要在宿主运行时重建 `lib/`」。

### 6. 创建 GitHub Release 并挂 `.tgz` 附件

**每个发布版本都要有对应的 Release**（v2.0.6 起一直如此）。tag 只是 git 里的锚点，Release 才是用户在
GitHub 上能看到的发布说明，也是仓库首页右侧的版本入口——**在本 fork 里，它还是分发物的挂载点**。

在 <https://github.com/zhaov2012/dsh-trae-connect/releases/new> 填写：

| 字段 | 填什么 |
| --- | --- |
| **Choose a tag** | 选 `vX.Y.Z`（第 4 步已推送） |
| **Release title** | `vX.Y.Z` |
| **Describe this release** | 见下方正文来源 |
| **draft / prerelease** | **都不勾**（与历史 Release 一致） |
| **附件** | **加**：`dsh-trae-connect-X.Y.Z.tgz`（每个 Release 一个 tgz 附件，这就是本 fork 的分发物） |

> 4.20.0 / 4.20.1 这两个 Release 当时是 **0 附件**（那时包还打算走 npm）；2026-12-19 给三个 Release
> 统一补挂了 `.tgz`，并且**重打成与各自 tag 逐字节一致的版本**（做法见第 7 步与 `docs/HANDOFF.md` §5.4）。
> 现在的状态是：**每个 Release 挂 1 个 `.tgz`**，且包内每个文件都与该 tag 的 blob 一致。

**正文来源**：优先复用 `CHANGELOG.md` 的 `## X.Y.Z` 一节，改写成面向用户的措辞（可参考
`docs/RELEASE_NOTES_v4.20.2.md` 与 `docs/RELEASE_NOTES_v2.4.0.md` 的写法：开头一段说明「这个版本修了什么」，再分新增/修复/测试，
末尾附 `v上一个版本...vX.Y.Z` 比较链接）。**正文必须与 CHANGELOG 的事实一致**，只是详略与语气不同。

> ⚠️ **Release 在 tag 之后创建，不要在之前。** Release 需要一个已存在的 tag（或由它顺带创建，
> 那就绕过了第 4 步「tag 指向版本提交」的约束）。先推 tag、再建 Release，两个锚点才指向同一提交。

> ⚠️ **Release 正文里的版本号、测试数、模型名单等数字要核对，不要凭印象写。** 例如「全仓 N 例测试」
> 取自 `pnpm run test` 的实际输出；README 里被移除的模型名要与当次实际生效的目录一致。

> **tag 之后若还有提交**（例如发布后补的文档、CI 修复），tag **不需要**跟着移动——只要那些提交
> 不影响发布产物即可（`docs/*.md` 不进包、`pnpm-workspace.yaml` 只影响本地与 CI 安装）。已推送的
> tag 是历史锚点，见第 4 步的说明。创建 Release 前用下面这条确认 tag 指向的树确实是待发布版本：
>
> ```bash
> git show vX.Y.Z:package.json | grep '"version"'   # 应显示 X.Y.Z
> git diff --stat vX.Y.Z HEAD                        # 应只有不影响发布产物的文件
> ```

### 7. 验证 Release 附件

分发物发出去了没有，**只看附件本身**——这不再是 npm 时代「查 registry」那一套。

1. **附件已出现在 Release 页面**：打开 <https://github.com/zhaov2012/dsh-trae-connect/releases/tag/vX.Y.Z>，附件列表里能看到 `dsh-trae-connect-X.Y.Z.tgz`。
2. **附件名正确**：必须是 `dsh-trae-connect-X.Y.Z.tgz`（版本号与 tag 对得上）。4.20.0 / 4.20.1 那两个附件各约 **1.05 MB**——**大小是这个量级才正常**；0 字节或只有几 KB，多半是把 GitHub 的错误页 / 登录重定向页当文件传上去了。
3. **能下载、能解开**：

   ```bash
   curl -fL -o dsh-trae-connect-X.Y.Z.tgz \
     https://github.com/zhaov2012/dsh-trae-connect/releases/download/vX.Y.Z/dsh-trae-connect-X.Y.Z.tgz
   ls -l dsh-trae-connect-X.Y.Z.tgz
   tar -tzf dsh-trae-connect-X.Y.Z.tgz
   ```

4. **内容与 tag 一致**：把解出来的文件逐个与 `git show vX.Y.Z:<path>` 比对（`lib/` 由 tag 源码重建后比对）。命令见第 8 步末尾的「手工等价步骤」。
5. **装得上**（可选但推荐）：两条安装路径各装一次，确认能进 DSH：

   ```bash
   dsh plugin --profile desktop add ./dsh-trae-connect-X.Y.Z.tgz       # 从附件装
   dsh plugin --profile desktop add github:zhaov2012/dsh-trae-connect  # 从 Git 仓库装
   ```

   装完要**重启对应 profile 的 DSH 进程**才生效。

### 8. 发布后一致性核验（推荐）

确认「发出去的 `.tgz` 附件」确实等于「tag 指向的源码」——防止发布时工作树里有未提交改动、或包构建自别的提交：

```bash
node scripts/verify-release.mjs --skip-npm            # 核验 package.json 里的当前版本
node scripts/verify-release.mjs --skip-npm 3.7.0      # 核验指定版本（复查旧 tag 时用）
```

> ⚠️ **必须带 `--skip-npm`。** 本 fork 不发 npm，registry 上永远查不到 `dsh-trae-connect`（E404）。
> 不带这个开关，脚本会在「registry 上确有该版本」那一段直接判**前置条件不满足**（退出码 `2`）——
> 那不是「发布有问题」，是**这套判据属于 npm 时代，在本 fork 不适用**。

脚本（`scripts/verify-release.mjs`）在 `--skip-npm` 下做完的事，逐项记录：

1. **tag 存在**，且 tag 里的 `package.json` 版本号就是待核验版本；
2. **报告 tag 之后的提交**（非阻塞）：tag 之后动过哪些文件、其中有没有随包文件；
3. **报告工作树是否干净**（非阻塞）：工作树不脏不改变 tag 的不可变性，只是提醒「你现在读到的可能不是发出去的那份」。

> **附件侧的两项不在 `--skip-npm` 的范围内**：**附件里每个文件与 `git show vX.Y.Z:<path>` 逐字节比对**、
> **`lib/`（构建产物，未纳入 git）由 tag 源码重建后比对**——这两项在脚本里挂在 registry 那条路径上，
> 本 fork 不走它。**所以它们由第 7 步的手工等价步骤完成**，别因为脚本绿了就以为附件也核过了。
>
> （npm 时代带 registry 的完整跑法是 22～23 项，取决于 HEAD 是否就是 tag；`--skip-npm` 下只剩上面这 3 项。）

> ⚠️ **重建 `lib/` 只能在临时副本里做，绝不要在宿主运行时重建工作树里的 `lib/`。** 脚本原本把重建放在
> **临时 worktree** 里（不碰工作树），2026-10-24 14:40 有人直接在宿主运行时重建了工作树的 `lib/`，
> 渲染进程连崩三次（`EXC_BREAKPOINT`/`SIGTRAP`），最后要人工重启应用。本 fork 不走脚本的重建路径，
> **手工做这一步时更要小心**：用 `git worktree add --detach` 起一份临时副本重建，别在仓库目录里
> `pnpm run build`。细节与对策见 [`DEVELOPMENT.md`](DEVELOPMENT.md)「危险动作：不要在宿主运行时重建 `lib/`」。

退出码即结论：`0` = 全部一致；`1` = 有不一致；`2` = 前置条件不满足（`--skip-npm` 下只剩「tag 不存在」这一种）——**`2` 不是「发不出去」，是「还查不了」**，两者不要混为一谈。

> 本脚本**不进发布包**（`package.json` 的 `files` 不含 `scripts/verify-release.mjs`）：
> 它核验的是本仓库的 tag 与 git 历史，对只拿到 `.tgz` 附件的用户没有意义（他们手里没有这个仓库的
> git 历史）。相反的，`scripts/verify-windows.mjs` 是**有意**随包分发的，供 Windows 用户做真机验证。

<details>
<summary>手工等价步骤（附件侧：脚本不可用时，或附件侧本来就要手工做）</summary>

```bash
# 1) 拿第 5 步打好的 tgz（或第 7 步从 Release 下载的那份），解开
cd /tmp && rm -rf verify && mkdir verify && cd verify
cp <仓库目录>/dsh-trae-connect-X.Y.Z.tgz .
tar -xzf dsh-trae-connect-X.Y.Z.tgz

# 2) 逐文件与 tagged 提交对比（仓库目录内执行）
cd /Users/<user>/DshProject/dsh-trae-connect
for f in CHANGELOG.md README.md README.en.md LICENSE THIRD_PARTY_NOTICES.md \
         cordis.patch.yml package.json screenshots.json; do
  a=$(shasum -a 256 "/tmp/verify/package/$f" | cut -d' ' -f1)
  b=$(git show vX.Y.Z:"$f" | shasum -a 256 | cut -d' ' -f1)
  [ "$a" = "$b" ] && echo "  ✓ $f" || echo "  ✗ $f"
done

# 3) lib/ 是构建产物（未纳入 git），改为「由 tagged 源码重建后比对」
pnpm run build
for f in lib/index.js lib/index.d.ts lib/client.js; do
  a=$(shasum -a 256 "/tmp/verify/package/$f" | cut -d' ' -f1)
  b=$(shasum -a 256 "$f" | cut -d' ' -f1)
  [ "$a" = "$b" ] && echo "  ✓ $f" || echo "  ✗ $f"
done
```

全部 `✓` 即发布链自洽（本仓库构建为确定性构建，同一源码重复构建产出相同文件）。

> 手工版本有两个已知盲点，脚本已闭合：清单只写了 8 个文件，而 `.tgz` 里实际有 **18 个**
> （`icons/`、`docs/assets/`、`scripts/verify-windows.mjs` 从未被核对过；脚本注释里写的「15 个」
> 是更早一版的数字）；以及 `git show` 默认按 UTF-8 解码，直接把 PNG 当文本会得到假的不一致。
>
> ⚠️ 上面第 3 段（重建 `lib/`）**不要在仓库目录里做**：那会改写宿主正在服务的 `lib/`（2026-10-24 的连崩三次）。
> 要重建就 `git worktree add --detach <临时目录> vX.Y.Z` 起一份副本，在副本里构建。
</details>


## 常见问题

- **`.tgz` 附件传上去大小不对（0 字节 / 只有几 KB）**：多半是把 GitHub 的错误页、登录重定向页或一个占位文件当成了附件。按第 5 步重新 `npm pack`（本地产物约 1.05 MB 量级），确认大小对得上，再删掉坏附件重传；重传后按第 7 步重验（名字、大小、能解开）。
- **忘了传附件**：Release 已发布但没有 `.tgz`，**直接在该 Release 页面编辑（Edit release）补传**，不要删了重建——tag 是历史锚点，重建会在 Releases 列表里留下两个指向同一个 tag 的条目。补传后按第 7 步再验一次。
- **`verify:release` 报 registry 相关的失败**：那是**判据用错了**，不是发布出了问题。不带 `--skip-npm` 时脚本会去 registry 查 `dsh-trae-connect`，而本 fork 从未发布过（必然查不到），脚本会以退出码 `2`「前置条件不满足」收场。本 fork 一律带 `--skip-npm`（`node scripts/verify-release.mjs --skip-npm`），跳过 registry 检查，只核 tag 侧与工作树；附件侧由第 7 步手工做。
- **已推送的 tag 能不能改**：**不能**。tag 一旦推送就是历史锚点（与 npm 时代「已发布版本不可覆盖」是同一条纪律，只是对象从 registry 换成了 git 引用）。要改内容就发下一个版本号。
- **忘了把 CHANGELOG 的标题日期定稿**：见第 4 步的说明——tag 已推送或附件已发布时不要移动 tag，留给下个版本修正。
- **本地开发与发布的关系**：本地开发用 `link:` 挂源码树，与发布互不影响——Release 上的 `.tgz` 是第 5 步打出来的静态产物（`lib/`、README 等），和本机源码树是两份东西。改了源码要 `pnpm run build` 并重启 DSH 才生效。
- **（npm 时代遗留，保留以备查）`npm publish` 报 EOTP / E409、发布后 `npm view` 还是旧版本**：这些判据建立在 registry 上，**本 fork 不发 npm，所以当前流程里没有对应项**。它们记下的教训仍然成立——2.4.0 当天 `pnpm publish` 报了 `ERR_PNPM_OTP_NON_INTERACTIVE`，据此判为「没发出去」，**判错了**：包在报这条错误之前就已上传完成（`registry.time` 与报错同一分钟），线上 `latest` 早已是 2.4.0；误判后重跑只得到 `E409 You cannot publish over the previously published versions`，而两次的 shasum 完全一致。2.5.0 实测 dist-tags 翻转约 90 秒；4.6.2 实录：缺一次性口令时 npm 会把它报成 `E404 Not Found` 而不是 EOTP（看日志里有没有 web-auth 那一串，正常是 `PUT 401 → web-auth → PUT 202`，缺 OTP 则**只有一条 `PUT 404` 就结束**）。版本号已被占用且无法复用时，正确做法是按第 2 步顺延到下一个版本号（参考 1.4.1→1.4.2 的编号顺延记录）。**换成今天的语言就是**：别拿一次命令的报错当结论，要看**分发物本身的实际状态**——本 fork 的判据是第 7 步：**Release 上的附件在不在、名字对不对、内容是不是这份源码**。
