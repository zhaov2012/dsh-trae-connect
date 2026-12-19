## v4.20.2（2026-12-19）

> **本版只有一件事：分发方式改了。** 插件的功能一个字没动——包名 `dsh-trae-connect` 从来没有发布到 npm registry，所以本 fork 不再走 npm，改用 **GitHub Release 的 `.tgz` 附件 + 从 Git 仓库安装**。已经在用 4.20.0 / 4.20.1 的人**什么都不用做**。

### 一、不再发 npm：这个包名从来没有进过 registry

**为什么。** 这个包名 `dsh-trae-connect` **从来没有发布到 npm registry**——`npm view dsh-trae-connect versions` 返回 E404。4.20.0 与 4.20.1 都只停在「本地 tag + GitHub Release」这一步，包从来没有真正落到 registry 上。

**为什么不接着往 registry 上发。** 往 registry 上发一个没人用过的包名，换不来任何用户；继续把一条走不通的安装路径（`npm i dsh-trae-connect`）写进文档只会让人以为装不上是自己机器的问题。所以本版把分发方式定死：

| 原来的分发方式 | 本版起 |
| --- | --- |
| `npm i dsh-trae-connect`（**从未成立过**） | 取消——这个包名不进 registry |
| GitHub Release（v4.20.0 / v4.20.1 当初是 0 附件，现已补挂 tgz） | GitHub Release，**每个版本挂 1 个 `.tgz` 附件** |
| 本机 `link:` 源码树 | 不变，仍是开发用的那条路 |

### 二、安装方式：三条路径

| 路径 | 做法 |
| --- | --- |
| GitHub Release 附件 | 到 Release 页下载 `dsh-trae-connect-4.20.2.tgz` 附件（每个版本一个），本地安装 |
| Git 仓库安装 | `dsh plugin --profile desktop add github:zhaov2012/dsh-trae-connect` |
| 本机源码树（开发用） | desktop profile 用 `link:` 指向工作副本；改了 `src/` 要重跑 `pnpm run build` 并重启 DSH |

**本版无代码改动，仅分发方式变更**：`src/`、`tests/` 的功能代码一个字没动（版本号那一处 bump 除外），变的是「包从哪儿来」。

### 三、对现有用户的影响：不需要任何操作

- **已经在用 4.20.0 / 4.20.1 的人什么都不用做。** 两个版本的 GitHub Release 都已建好，源码内容与本版一致——本版只改了分发方式，没碰任何功能。
- **没有迁移成本。** npm 那条安装路径从来不存在过（这个包名一次都没进过 registry），所以不存在「从 npm 迁到 GitHub」这件事：没人从 npm 装过这个插件，也就没有什么要从 npm 上撤下来。
- **功能面没有变化。** 本版不含任何功能改动，也不含任何 bug 修复；网页登录、命令行登录、只留国内版那几件事都还是 4.20.1 里的原样。

### 与上游的版本关系

本 fork 的版本线不变：基线仍是上游 **4.19.21**，4.20.2 是在本 fork 自己的 4.20.1 之上继续改出来的，**没有并入任何新的上游版本**。上游同期在动的多区域支持与缓存用量回填，在这个版本里仍然没有——4.20.2 没有一行代码改动。

### 版权与署名

本 fork 按仓库守则保留上游作者的版权署名，两行归属**逐字照抄 `LICENSE`**，不改写、不意译：

- 上游作者（`LICENSE` 第 4 行）：`Copyright (c) 2026 LaoDing (original dsh-connect-trae)`
- 本 fork（`LICENSE` 第 3 行）：`Copyright (c) 2026 abner (dsh-trae-connect fork)`

`LICENSE`、`package.json` 的 `copyright` 字段与双语 README 的「许可证」一节三处保持一致。**本版无版权归属变化**。

### 测试

本次无代码改动，仅分发方式变更——**没有新的测试口径**：4.20.1 那次实测的 `pnpm run check` 与 `pnpm run verify:privacy` 结果对这份源码仍然适用。

**Full Changelog**: https://github.com/zhaov2012/dsh-trae-connect/compare/v4.20.1...v4.20.2
