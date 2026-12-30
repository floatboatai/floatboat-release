# Floatboat Release

本仓库负责 Floatboat Desktop 的正式版、RC 与 Nightly 发布。

## 默认发行矩阵

正常发布仍只需要提供一次 Desktop 源码 `repo_ref` 和一次 Floatboat 基础 `version`。正式版流水线从同一源码提交自动派生三个应用版本，macOS/Windows 部分包含九个主安装包：

| 发行变体 | 应用版本 | macOS arm64 | macOS x64 | Windows x64 |
| --- | --- | --- | --- | --- |
| Floatboat | `X.Y.Z[-qualifier]` | DMG | DMG | EXE |
| Floatboat 国内包 | `X.Y.Z-cn[-qualifier]` | DMG | DMG | EXE |
| Floatboat DeepSeek Agent | `X.Y.Z-deepseek[-qualifier]` | DMG | DMG | EXE |

每个 macOS 构建还会生成对应架构的 updater ZIP，因此 macOS/Windows 制品集合为 9 个主安装包加 6 个 macOS ZIP。

RC 和正式 stable 默认选择 `platforms=macos,windows,linux`、`linux_package=auto`、`upload_uos_store=false`。准备阶段将 `auto` 按发布类型解析：Floatboat RC 构建 UOS amd64、arm64 两包，国内包只构建通用 DEB；正式 stable 构建通用 Linux 和 UOS 两套 amd64、arm64 安装包。两套 DEB 仅供手动下载安装，不进入 updater metadata；流水线不登录统信商店、不上传商店、不提交审核。

- `release.yml` 默认仍通过 `desktop_variant=all` 构建三变体九包。
- 国内包（`floatboat-cn`）只含国内厂商模型，应用名为 `Floatboat CN`，可与 Floatboat 同时安装，制品名为 `Floatboat-CN-*`。macOS 用单独的证书和公证账号，发布前要配好六个 secret：`APPLE_CN_CERTIFICATE`、`APPLE_CN_CERTIFICATE_PASSWORD`、`APPLE_CN_IDENTITY`、`APPLE_CN_ID`、`APPLE_CN_APP_SPECIFIC_PASSWORD`、`APPLE_CN_TEAM_ID`，缺一个就构建失败，不会改用 Floatboat 的证书；Windows 仍用现有的 Racent 签名。它发布到 `floatboat-cn/` S3 前缀，并把地址写到官网的 `DOWNLOAD_CN_*` 配置（macOS、Windows 三项，构建 Linux 时再加 amd64、arm64 两项），由 aoe-backend 给国内 IP 使用；aoe-backend 要先部署支持这些字段的版本，否则最后的同步步骤会失败。
- 国内包 RC 使用 `version=X.Y.Z-rc.N`、`desktop_variant=floatboat-cn`、`is_rc=true`、`package_set=app` 和 macOS + Windows（可加 Linux，只有通用 DEB）。只构建 macOS arm64，签名和公证要求与正式版相同，使用 `cn-vX.Y.Z-rc.N` 预发布 tag。安装包发布到 `https://release.aoe.chat/internal/rc/floatboat-cn/` 供手动下载；同一版本不能覆盖成不同内容，要重新打包请递增 `N`。国内包客户端只自动更新到 stable，所以 RC 不写任何 updater feed，不修改 `internal/channel.yml` 和官网下载地址，也不影响 Floatboat RC。带 `-rc.N` 的国内包版本不接受 `is_rc=false`，避免误发成正式版。
- 国内包还没有正式版、需要先用 RC 顶上时，在国内包 RC 的参数上加 `cn_rc_live=true`。它会同时构建 macOS x64（官网要求两种架构都有才切换），把安装包发布到正式目录 `floatboat-cn/`，并把官网的 `DOWNLOAD_CN_*` 指向这个 RC，中国大陆访客会立即下载到它。仍不写 updater feed；发布正式版后，官网地址会被覆盖，已安装的 RC 会自动升级到正式版。想先装包验证再上线，加 `cn_rc_sync_site=false`：安装包照常发布，官网地址不动，确认能正常对话后再把 `DOWNLOAD_CN_*` 改成新地址。撤下 RC 时，在官网后台清空 `DOWNLOAD_CN_*`。
- 单独补发国内包使用 `desktop_variant=floatboat-cn`：仅允许 `is_rc=false`、`build_profile=release`、`package_set=app` 和 macOS + Windows（可加 Linux，`linux_package` 只接受 `auto` 或 `deb`，没有 UOS 专包），使用独立 `cn-vX.Y.Z` tag，不更新其他变体的 feed、制品或下载地址。
- Desktop 源码还不支持国内包时（旧版本线的热修复），`desktop_variant=all` 会告警并跳过国内包，只发六个主安装包，国内包的 feed 和官网地址保持原样；`desktop_variant=floatboat-cn` 会在构建前失败。
- 国内包跳过或暂停发布时，国内访客会一直下载到 `DOWNLOAD_CN_*` 里的旧版本；要改给全球包，在官网后台清空这些字段。
- 仅在 DeepSeek 正式版灰度或自动更新验收时，可使用 `desktop_variant=deepseek-agent`：流水线只构建三个 DeepSeek 主安装包和两个 macOS updater ZIP，使用独立 `deepseek-vX.Y.Z` tag，只发布 `deepseek-agent/` S3 前缀，不更新 Floatboat feed、制品或网站下载地址。
- DeepSeek-only 仅允许 `is_rc=false`、`build_profile=release`、`package_set=app` 和 macOS + Windows 完整平台组合，避免把部分制品误标成正式发布。
- `nightly.yml` 只构建 Floatboat macOS arm64、Windows x64 两个主安装包及 macOS arm64 updater ZIP。RC 默认另有两份 UOS DEB；两者不构建 DeepSeek Agent、macOS x64 或 test launcher。RC 使用 `package_set=app`，一次只构建一个变体：`desktop_variant=floatboat`，或单独构建国内包的 `floatboat-cn`。
- 正式 stable 默认包含九个 macOS/Windows 主安装包、四个通用 Linux DEB（Floatboat 和国内包各两个）和两个 UOS DEB，必须全部构建成功；Nightly/RC 要求 Floatboat macOS arm64 与 Windows x64 同时成功。选择 UOS 的 RC/stable 还要求 UOS 双包构建及 CDN 回读校验成功，缺少任一必需平台都不创建 Release 或写 feed。
- 正式版分别生成 Floatboat、国内包与 DeepSeek Agent 自动更新元数据。DeepSeek RC 与 Nightly 只提供手动下载，不写入自动更新 feed。
- Floatboat 正式制品与 `latest*.yml` 上传到 S3 根路径；国内包与 `floatboat-cn*.yml` 上传到 `floatboat-cn/` 前缀；DeepSeek 正式制品与 `deepseek-agent*.yml` 上传到 `deepseek-agent/` 前缀。
- 正式版发布会先校验六份 updater 元数据中的版本、文件集合、大小和 SHA512，再上传并通过 S3 `head-object`
  核对对象；CloudFront 失效完成后还会从公网回读 feed 及 HEAD 所选全部制品，任一不一致都会阻止发布任务成功。

社区与产品信息见 [floatboat.ai](https://floatboat.ai)。问题可在本仓库提交，或联系 contact@floatboat.ai。

## 多平台 test 安装包

`release.yml` 的 `X.Y.Z-test.N` 版本使用 `desktop_variant=floatboat` 或 `floatboat-cn`（国内包，Linux 只能选 `linux_package=deb`）、`is_rc=false`、
`build_profile=release`、`package_set=app`。`platforms` 可选择 macOS、Windows、Linux 或现有多平台组合；
macOS 只构建 arm64，Windows 为 x64，Linux 按 `linux_package` 构建普通 DEB、UOS 或两者的 amd64/arm64 包。

test 保留正常签名、公证、运行时与包结构检查，仅保存 Actions artifacts，不创建 tag、GitHub Release、
更新 feed 或通知，也不更新官网及 UOS 下载地址。所有选中平台都成功后，汇总任务核验安装包集合；
普通 Linux 与 UOS 的同名 DEB 分目录保存，避免相互覆盖。UOS 包内部版本按要求转换为 `X.Y.Z.N`，
下载文件名仍保留 `-test.N`。

## Windows 音频组件缓存

Release（含 test）和 Nightly 的 Windows x64 job 共用 FFmpeg 编译产物缓存。首次编译后，流水线校验
`ffmpeg.exe`、`ffprobe.exe` 的版本、PE 架构、文件摘要和许可证，并立即保存未签名的音频组件；后续应用打包失败也不会丢掉这次缓存。

缓存身份包含目标平台和架构、FFmpeg 源码 SHA-256、构建脚本与参数、实际 GCC/binutils/MinGW 工具链身份。
相同输入可跨应用版本及 Floatboat/DeepSeek Agent 变体复用；源码、构建配置或工具链变化会使用新缓存键。
恢复仅使用完整键，命中后仍重新校验产物；缺失、损坏或身份不符时重新编译。缓存服务暂时不可用时也会继续编译与校验，
不会用缓存命中状态替代实际产物检查。

缓存只保存 Windows FFmpeg 输入目录，不保存应用安装包或签名结果。macOS 和 Linux/UOS 的现有构建流程保持原样。
本仓库的缓存契约与工作流接线测试通过 `node --test .github/scripts/windows-ffmpeg-cache*.test.cjs` 运行。

## 声纹推理依赖缓存

Release 和 Nightly 的 macOS arm64/x64、Windows x64 应用 job 缓存 pnpm store 中的原始依赖，
其中包含 Sherpa/CAM++ 与 ONNX 的预编译运行库。每次仍执行冻结锁文件的安装、pnpm store 完整性检查和目标平台原生库加载检查，
通过后立即保存缓存；不会因为命中缓存而跳过依赖安装或应用后续的原生模块重建。

完整缓存键绑定依赖、安装配置、目标平台与架构、Node 和 pnpm 版本，应用版本变化不会单独使其失效。
缓存恢复不使用宽泛前缀；缓存服务不可用时正常下载依赖，依赖或原生库校验失败则停止打包。
历史源码未声明的声纹依赖会由校验脚本明确跳过。

此缓存不保存模型、`node_modules`、安装脚本生成的重建结果或签名应用，模型缓存见下一节；
Linux/UOS 和 test launcher 不接入该缓存。可运行 `node --test .github/scripts/speaker-runtime-cache*.test.cjs` 验证缓存身份与工作流契约。

同仓 PR 修改缓存逻辑时，`verify-speaker-runtime-cache.yml` 在三个目标平台各执行两轮独立 job：首轮安装、验证并保存，
第二轮必须命中相同缓存并再次通过安装与原生加载验证。两轮固定使用同一源码 SHA；该验收不制作或发布安装包。

## 声纹模型缓存

Release 和 Nightly 中实际会构建的 macOS、Windows job 共用一份 CAM++ 声纹模型缓存；macOS x64 只有正式版构建，Nightly、RC 和 test 不构建。
缓存键由版本号 `v1` 和模型 SHA-256 组成，哈希从源码仓库 `scripts/bundle-speaker-model.mjs` 读取；模型版本不变就复用，升级后自动使用新键。
恢复后仍由该脚本重新校验哈希，缺失、损坏或缓存服务不可用时照常下载；源码 ref 不含该脚本时整组步骤跳过。
提前准备最多等 5 分钟，失败或超时不终止 job，由应用打包内的同一脚本按原有重试继续，仍失败才终止，不会打出缺模型的安装包。
已命中的缓存不会重新保存。若内容损坏或脚本改了目录结构，升级键里的版本号，或在仓库 Actions 的 Caches 页面删除 `speaker-model-v1-` 开头的缓存。
Linux/UOS 和 test launcher 不接入。可运行 `node --test .github/scripts/speaker-model-cache-workflow.test.cjs` 验证。

## Linux 双通道打包

当 `release.yml` 的 `platforms` 包含 `linux` 时，`linux_package=auto` 默认在 RC 解析为 `uos-floatboat`，在正式 stable 解析为 `deb-and-uos`。显式选择 `deb`、`uos-floatboat` 或 `deb-and-uos` 仍受支持；完整 RC 只接受解析后的 `uos-floatboat`。正式版默认生成以下四包：

| 包类型 | amd64 | arm64 | 用途 |
| --- | --- | --- | --- |
| 普通 Linux DEB | `Floatboat-<version>-amd64.deb` | `Floatboat-<version>-arm64.deb` | 通用 Debian 系发行与手动下载 |
| UOS 专用 DEB | `Floatboat-<version>-amd64.deb` | `Floatboat-<version>-arm64.deb` | UOS 手动安装，固定使用 `control.tar.gz` 与 `data.tar.gz` |

两套包使用独立的 Actions artifact 名称与目录，避免同名包互相覆盖。普通 Linux 包位于 `https://release.aoe.chat/Floatboat-<version>-<amd64|arm64>.deb`；UOS 安装包分别发布到：

- RC：`https://release.aoe.chat/internal/rc/uos/Floatboat-<version>-<amd64|arm64>.deb`
- stable：`https://release.aoe.chat/uos/Floatboat-<version>-<amd64|arm64>.deb`

UOS 双包先验证包身份、架构和版本，再上传 S3、校验远端 SHA256 并完整下载回验 CDN，成功后才允许发布 updater feed 或切换 RC 首选轨道。同一版本对象只允许复用相同内容，禁止覆盖不同内容。下载链接写入 Actions Summary 和既有发布通知。RC 不修改官网稳定版下载地址；stable 沿用官网 UOS 下载地址同步。该路径始终使用 `upload_uos_store=false`，不需要统信账号或密码。

官网当前标为“Linux”的入口读取 `DOWNLOAD_UOS_AMD64_INSTALLER_URL` 和 `DOWNLOAD_UOS_ARM64_INSTALLER_URL`，正式发布通过现有接口更新并回读这两个 UOS 专包地址。官网没有独立的 `DOWNLOAD_LINUX_*` 配置字段；Floatboat 通用 Linux DEB 以 CDN 直链提供，不覆盖官网 UOS 地址。国内包的通用 DEB 写入 `DOWNLOAD_CN_LINUX_AMD64_INSTALLER_URL` 和 `DOWNLOAD_CN_LINUX_ARM64_INSTALLER_URL`，只给国内 IP 的非 UOS 系统。

仅运行 Linux 平台的正式 release-profile 时，普通包保留为 Actions artifact，UOS 包沿用原有的构建成功条件发布。`uos_upload_location` 默认值不影响这条普通分发路径。

需要在发布前只验证四个 Linux 包时，使用 `is_rc=true`、`platforms=linux`、`linux_package=deb-and-uos`、`desktop_variant=floatboat` 和 `package_set=app`。该组合使用 release 构建配置，只生成 Actions artifacts，不创建 CDN 对象或更新官网安装包地址。

只需要 UOS 的 amd64、arm64 两个安装包时，将上述组合的 `linux_package` 改为 `uos-floatboat`，并保持 `upload_uos_store=false`。双包分别保存在 `uos-linux-x64`、`uos-linux-arm64` Actions artifacts 中，保留 7 天；不会上传统信商店、创建 GitHub Release 或更新自动更新通道。

Linux 仅构建 Floatboat，不构建 Floatboat DeepSeek Agent。未在 `platforms` 中选择 `linux` 时，现有 macOS 与 Windows 流程不受影响。

## macOS 签名后运行门禁

Release、RC 与 Nightly 在签名/公证检查之后、收集制品之前，使用源码仓库的
`scripts/packaging/packaged-workbench-runtime.mjs` 检查最终包内 Node 的 JIT 热循环、SQLite 读写备份，
并编译内置工作台模板。`node --version`、架构和签名校验不能替代实际脚本执行。
探针不修改签名包、不安装依赖；失败会阻止该平台上传制品。

此门禁依赖选定源码 ref 中的探针脚本：源码仓库修复应先合入，再启用本仓库步骤。
缺少探针的历史 ref 会明确失败，不静默跳过；重建旧版本时需先将签名修复和探针带入专用源码分支。

## 内部自动更新轨道

内部 Floatboat updater 使用独立前缀，不影响正式版 stable feed：

- `s3://aoe-desktop-releases/internal/nightly/`：Nightly 的 `latest-mac.yml`、`latest.yml` 及其引用的 Floatboat macOS/Windows 制品。
- `s3://aoe-desktop-releases/internal/rc/`：RC 的同类文件。
- `s3://aoe-desktop-releases/internal/channel.yml`：受控客户端策略，固定 schema 为 `schemaVersion: 1` 与 `preferredPrerelease: nightly|rc`。

两个内部轨道的自动更新都只发布 Floatboat；国内包 RC 只把安装包放在 `internal/rc/floatboat-cn/`，不进入轨道。Floatboat DeepSeek Agent 制品和元数据一律排除；测试、`internal-test`、launcher-only、缺少必要 macOS/Windows 构建的任务也不会写入内部 feed。macOS 架构集合以本次 `latest-mac.yml` 的完整声明为准，因此当前 Nightly 或 RC 只有 arm64 时可以发布，但 arm64 updater ZIP 与 Windows x64 EXE 是最低门槛。默认 RC 的 UOS 双包另外发布到 `internal/rc/uos/`，不加入这两份 updater metadata，双包 CDN 验证失败也会阻止内部 feed 发布。

每次 Nightly 或 RC 完整发布成功后，本次轨道会自动接管 `internal/channel.yml`，因此最后成功发布的预发布类型就是内部客户端当前检查的类型。切换只发生在本地 metadata 校验、immutable 制品上传与 S3 校验、no-cache metadata 上传、CloudFront 失效、公网 metadata 回读及所有制品 HEAD 校验全部成功之后；失败或部分发布不会改变当前首选轨道。stable 发布不修改内部策略。

内部发布采用失败关闭门禁：任何缺失制品、版本/文件集合/大小/SHA512 不匹配、DeepSeek 污染、S3 属性异常、CloudFront 后公网内容未收敛，都会令发布步骤失败；策略文件不会在轨道内容完成验证前上传。

## UOS 工作台审核包准备

统信商店的包上传、提交审核和状态回读由 **UOS 工作台** 执行。`release.yml` 负责构建或复用 amd64/arm64 双包、校验内容，以及准备工作台可下载的 CDN 制品；它不登录统信平台，不读取统信账号凭证，也不执行商店发布器。Actions 运行成功只表示审核下载已准备好，不表示已经送审。

为兼容现有调用，输入名 `upload_uos_store` 保留，默认仍为 `false`。设为 `true` 的含义是“准备工作台审核下载”。`uos_upload_location` 默认且唯一支持的执行位置是 `workbench`；旧调用显式传入 `actions` 并开启 `upload_uos_store` 会在构建前明确失败，避免旧客户端将成功结果误认为已经自动送审。`upload_uos_store=false` 的普通发布与仅出包任务不受默认 `workbench` 影响；稳定版官网 CDN 分发沿用原有条件。

准备审核下载时，使用 `desktop_variant=floatboat`、`linux_package=uos-floatboat`、`build_profile=release`、`package_set=app`、`skip_release_notes=true`，并提供不可变的源码 SHA。RC 使用 `platforms=linux`、`is_rc=true`；稳定版使用 `is_rc=false` 且平台包含 Linux。仅当 `com.floatboat.desktop` 的双架构包均成功构建或经来源校验恢复，并通过无凭证校验后，才发布审核下载。

`reuse_uos_run_id` 默认为空，正常流程构建双包。需要复用时，填入本仓 `main` 上已完成的 `release.yml` 运行 ID，并指定与来源相同的 `version`、`repo_ref`；复用还要求 `upload_uos_store=true` 和 `platforms=linux`。恢复任务核对来源运行、成功任务、唯一未过期制品、原清单、源码 SHA、包版本、架构、大小和摘要，再保存为当前运行的制品。当前清单使用真实的新运行身份，并在 `buildSource` 保留原来源；任何来源不一致都会在准备 CDN 下载前失败。

审核包、清单和下载索引发布到 `https://release.aoe.chat/uos/review/`，按版本、来源 SHA 与完整内容 SHA 寻址，不修改官网正式下载指针。已有对象只有摘要和大小相同时才能复用。CDN 完整下载回验后，输出 `uos-review-downloads-<UOS版本>-<run>-<attempt>` 制品。工作台核验并下载双包，用户在官方页面登录后，由工作台所在机器完成上传、提交和回读。

只重跑失败的审核下载准备任务时，沿用无凭证校验任务输出的清单 artifact ID、摘要及生成轮次。清单必须属于同一次 workflow run 和源码，生成轮次必须与上游输出一致且不晚于当前执行轮次。下载索引的 `github` 保留清单来源，`executionGithub` 记录本次实际执行。修改工作流后应发起新运行，旧运行的重跑仍使用原来的工作流提交。

UOS 包版本遵循四段规则：稳定来源 `X.Y.Z` 生成 `X.Y.Z.0`，RC 来源 `X.Y.Z-rc.N` 生成 `X.Y.Z.N`。仅需两个安装包、不准备审核下载时，使用前述 Linux 双通道打包章节的 UOS 仅出包参数。

## UOS 独立登录诊断

**UOS Authentication Check**（`uos-auth-check.yml`）是手动从 `main` 发起的独立诊断入口，仅验证开发者会话和 `com.floatboat.desktop` 的应用身份，不构建、下载、上传或提交安装包。它不由 `release.yml` 调用，也不代表工作台已经登录或已经送审。

该诊断使用 `uos-app-store-production` Environment：部署分支只允许 `main`，Environment Secrets 保存 `UOS_STORE_USERNAME` 与 `UOS_STORE_PASSWORD`，可按需配置 required reviewers。凭证不写入 workflow、仓库变量、安装包、日志或制品。临时浏览器会话在任务结束时清理；遇到 CAPTCHA、MFA、账号绑定或授权确认等人工交互时停止。失败只输出固定错误码与脱敏分类。

`.github/scripts/uos-store-publisher.cjs` 等既有上传脚本保留作兼容与协议测试，`release.yml` 不再执行这些脚本。独立登录诊断沿用固定版本的 `.github/scripts/uos-browser-runtime`，在注入凭证前安装依赖和 Chromium；离线浏览器回归通过 `UOS_BROWSER_OFFLINE_TEST=true` 运行 `uniontech-browser-authenticator.integration.test.cjs`，只使用假页面和假凭证，不访问真实统信账号。

## 中国大陆的海外版下载限制

`cloudfront/china-installer-gate.js` 是给 `release.aoe.chat` 用的 CloudFront Function。启用后，中国大陆 IP 不能新下载海外版安装包，浏览器会跳到官网下载页。已安装的海外版仍能更新，国内包（`floatboat-cn/`）、`deepseek-agent/`、`uos/` 和 `internal/` 不受影响。

合入仓库不会让它生效，需要有 CloudFront 权限的人手动启用：

1. 先确认国内包已正式发布、官网已给大陆访客提供国内包。提前启用会让大陆用户两个版本都下不到。
2. 新建 CloudFront Function，运行时选 `cloudfront-js-2.0`，贴入该文件并发布。
3. 在 Origin request policy 里加上 `CloudFront-Viewer-Country`，函数才能读到国家。不要加进 Cache policy，否则缓存会按国家拆开。没有这个头时函数一律放行。
4. 把函数关联到默认行为的 Viewer request。
5. 用大陆网络验证：浏览器打开海外版安装包会跳到官网，已安装的海外版能更新，国内包能下载。再用海外网络确认下载不变。

撤销时取消函数关联即可，不用动文件。大陆用户手里的旧引导安装器启用后会下载失败，需要改用官网的国内包。

## 引导安装器与聚合站渠道包

`bootstrap-installers.yml`（手动触发）构建 Windows、mac 的引导安装器，并按渠道码批量生成聚合站渠道包。引导安装器运行时从 CDN 拉最新客户端，本身很少变动，所以不随客户端发版跑；只有 `floatboat-installer/` 改动后或新增渠道时才需要触发。

- `repo_ref`：aoe-desktop 的分支、tag 或 SHA。
- `channels`：渠道码，逗号或空格分隔，须先登记在归因服务的 `distribution_channels` 表。留空只构建官网包。
- Windows 在 Linux 上用 `makensis` 编译，渠道包由 `scripts/packaging/stamp-channel-installer.mjs` 在 exe 末尾追加渠道码，不重新编译。
- Windows 渠道包写完渠道码后，在 Windows runner 上用和客户端 Setup 相同的锐成证书签名（每个渠道计 1 次签名费用），再校验签名、时间戳，并用安装器自己的脚本读回渠道码。签名后不要再改文件，否则签名失效。
- Windows 官网包不签名：官网下载时会往 exe 末尾追加归因 token，签过名的文件再追加，签名就失效了。
- mac 每个渠道单独构建、签名、公证（渠道码写进 `Info.plist`，改动会使签名失效），对外产物是签名、公证、钉章的 dmg，并校验签名、公证和渠道码。
- 交给渠道的文件统一叫 `Floatboat-Installer.exe` / `Floatboat-Installer.dmg`（渠道码已写在包里），在 artifact 的 `deliver/<渠道码>/` 下。
- `publish_channels=true` 时把渠道包上传到 `https://release.aoe.chat/installer/channels/<渠道码>/` 并刷新 CDN。官网安装器只作为 artifact 产出，不会自动替换线上文件。

```bash
gh workflow run bootstrap-installers.yml -R floatboatai/floatboat-release --ref main \
  -f repo_ref=dev -f channels="agg_a,agg_b" -f publish_channels=true
```
