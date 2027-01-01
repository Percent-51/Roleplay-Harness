# 从冻结提交导出公开源码

在仓库根目录使用 Node.js 24 和本机 Git。只选已审核的、可信的本地提交：独立审计和冷跑会执行该提交中的脚本。不要把开发仓的分支、对象库或历史推送到公开仓。

```sh
node tools/public-source-export/export-public-repo.mjs --out ../public-candidate --verify-cold
```

默认一次性冻结 HEAD；`--commit <完整提交号或本地引用>` 指定其他版本。输出父目录必须已存在，输出目录须在仓外且不存在或为空。报告是 `<out>/public-export-manifest.json`；只有所有静态闸门通过、无待核路径且请求的冷跑通过才交付 `<out>/source/`。阻断（BLOCK）或存在待核路径（REVIEW）只留报告，不留候选源码。省略冷跑仅可得到静态候选，冷跑标为 SKIP，不能据此放行。退出码 0 表示请求的检查通过，1 表示阻断或待核，2 表示参数或导出失败。报告含源码相对路径、行号、规则和摘要，内部复核用，不随 source 发布。

## 交付边界

- 从 Git 树读取模式、路径、长度与对象号，按对象读取原始字节，核对对象身份。只接受普通文件；不解引用符号链接或子模块，不读取工作区文件、索引、忽略规则、替换引用或历史。冻结后工作区的改动和本工具尚未提交的版本均不会混入。每个文件列出 SHA-256、字节数和 Git 模式，报告本身在树外，不参加自哈希。审计与冷跑结束后再对照清单核验完整目录；额外文件、缺件、内容改变和链接都阻断。
- 白名单见 `policy.mjs`。保留产品模块、构建与维护脚本、公共工具、协议、模板、产品说明、用户指南、开发接口文档、法律文件和明确选定的离线测试及助手。官网独立维护，不随客户端源码导出。不将开发档案直接当成公开文档。不导出协调记录、私人目录、凭据文件、测试存档、第三方原卡与未确认分发权的作品、快照、旧副本、依赖缓存、归档包和源码映射。不根据扫描结果自动删代码、改文档或伪造许可。新增公开资料先核权，再调整白名单。
- `legal`：根 `LICENSE` 和世界书随附的 `packages/compatibility/st-compat/worldbook/LICENSE.upstream` 均须单独提供完整 GNU AGPL v3 正文，按空白规范化后的全文校验，缺件或截断会阻断。另核第三方索引及主要 NOTICE，具体来源与修改范围见[世界书通知](../../packages/compatibility/st-compat/worldbook/NOTICE.md)。`audit`：直接从候选树运行原版 `node tools/audit-public-release.mjs --dir <source>`，保留其退出状态、发现和文件数。`clean`：按行检查开发路径、疑似凭据、私钥与净室名称，不回显命中原文。生产及工具路径阻断；说明文档、测试参考路径、系统目录与占位路径列为 review，公开前逐条确认和清理，不表示可以原样公开。独立审计对受限许可与已核字节的裁决不被本工具覆盖。
- `cold`：用导出目录作为 cwd，按文件启动独立 Node 进程，清空外部模块、预加载和开发配置，临时 HOME、TEMP、TMP、TMPDIR 与测试写入目录单独创建。独立审计、ST、LW、Memory 用 Node 权限模式限制读写；Node 24 权限模式禁止 fsyncSync，AT 和 ST/AT 迁档使用原生模式，仍使用独立目录与最小环境。套件不使用外部模型与网络；缺文件、失败、零测试、跳过或超时均拒绝。首次只读审查应确认选中提交的测试与审计器可信；本工具不是运行不可信代码的安全沙箱。

## 冷跑范围与复测

七个入口由 `suites` 固定：ST 请求选项、AT 引擎、LW 团队引擎、Memory v2、ST/AT 原生迁档、LW 迁档及桌面宿主分叉、桌面经典书架。经典书架保留原目录顺序与身份核验；仅完整开发发行携带扩展作品登记模块，公开树只加载三份授权示例。扩展已登记但供件残缺时仍失败。只有公开清单授权的作品目录可进入导出。桌面书架与候选装配共用标准包登记表：可选包整目录未供应则不登记，已供应却缺 work.json 必须报错；必需包始终检查。静态检查列出缺件 MISSING_BUILTIN_WORK，冷跑再从独立目录启动正式 LW 宿主。

在开发仓运行 `node --test tests/release-compliance/public-source-export.test.mjs`。默认冻结测试启动时的 HEAD；可用 `RPH_EXPORT_TEST_COMMIT` 固定版本，`RPH_EXPORT_TEST_REPORT` 指定仓外不存在的清单文件以留证。回归通过表示工具执行正确，包括对不合格提交拒发；只有真实导出清单的 `status: PASS` 才表示四道闸门全过。测试与导出临时目录在正常退出时自动回收。

<a id="offline-tests"></a>
## 在公开源码里运行七组离线测试

在源码根目录用 Node.js 24（已验证 24.20.0）运行下列命令。只需随源码提供的文件和可写的系统临时目录，无需 Git、额外安装依赖或配置模型。

```sh
node tools/self-check.mjs
```

每行对应 [`suites`](policy.mjs) 里的一份测试文件。七行都显示 `PASS` 才算通过。每份文件在单独进程运行，临时目录由测试程序回收；若有一份没有实际运行测试、跳过用例或执行失败，命令就返回非零退出码。根目录下的 `npm test` 查找完整开发仓的顶层测试文件，不用于这份源码。

发布团队仍须复核素材授权、完整对应源码、依赖供应、产品实机表现和最终对外仓的可达历史。本工具不初始化仓库、不发布，也不代替法律审阅或多平台打包验证。

## 在其他开发机构建

### Windows：先备齐三个目录的依赖

使用同一版源码和原始行尾。发行审计按原文件字节核验，Git 检出时不要自动转换换行。Windows x64 需 PowerShell 7、系统 Windows PowerShell、.NET Framework 的 64 位 `csc.exe` 和 GAC 中的 `Microsoft.VisualBasic.dll`。下列命令从源码根目录运行，需能取得锁文件指定的依赖。根目录安装不会替这三个目录准备依赖。

```powershell
# 客户端：pnpm 9.15.9，按原锁使用 esbuild 0.28.2。
pnpm --dir packages/client/creator-panel install --frozen-lockfile --config.auto-install-peers=false
if ($LASTEXITCODE) { throw '客户端依赖安装失败' }

# 两个运行时各有一份 package-lock.json，不能共用一个 node_modules。
foreach ($runtime in 'agent-tavern-runtime', 'cooperative-rp-runtime') {
  npm ci --prefix "packages/$runtime/dsh-runtime" --include=optional
  if ($LASTEXITCODE) { throw "$runtime 依赖安装失败" }
}
```

构建器按各自的锁核对包版本、依赖和许可证。请保留本平台的可选依赖，不要用指向其他目录的链接替代运行时的安装文件。

如果这三套依赖已在另一处按相同锁准备好，可以保留只读源码，在下面的 Windows 构建命令末尾加 `--dependency-root <供件根的绝对路径>`。供件根下沿用上述三个子目录，各自有独立的 `node_modules`。只从那里加载锁定的编译器及运行时依赖；适配器、客户端和两份运行时锁都以本次源码为准。缺件或错版即停，不回落到另一套安装。此选项用于无 Git 的 Windows 重建，不与 `--release-head` 并用。

首次构建前，在源码根目录用 PowerShell 7 准备仓外输出目录。若已指定 `RPH_STORAGE_ROOT`，请使用仓外的绝对路径。只建 `builds` 父目录；具体版本的目录由构建器独占创建，重试时另取新名称，保留上次输出。

```powershell
if (!$env:RPH_STORAGE_ROOT) { $env:RPH_STORAGE_ROOT = Join-Path $HOME RPH-Storage }
if (![IO.Path]::IsPathFullyQualified($env:RPH_STORAGE_ROOT)) { throw '请指定绝对路径' }
$relative = [IO.Path]::GetRelativePath($PWD.Path, $env:RPH_STORAGE_ROOT)
if (![IO.Path]::IsPathRooted($relative) -and $relative.Split([IO.Path]::DirectorySeparatorChar)[0] -ne '..') {
  throw '请选择源码目录之外的存储根目录'
}
[void][IO.Directory]::CreateDirectory((Join-Path $env:RPH_STORAGE_ROOT builds))
```

再按[Windows 构建指引](../../packages/desktop-release/installer02/portable-paths.md#两端共用的第三方输入)准备 Electron 44.7.0、Node.js 24.20.0 和按上游锁安装依赖的 SillyTavern 1.19.0，显式传入 `--st-distribution-root` 和同版 `windows-audit.json`。没有 Git 元数据的源码包省略 `--release-head` 和 `--portable-zip`，可按指引构建便携目录和安装程序。发行方需从实际构建的 Git 提交取得完整提交号，不能用其他仓的提交号代填 `sourceRevision`。

### 从作品原稿复核《末日边缘》四个开场

源码已包含三版开场，构建时不必重写。要在没有 Git 的目录中确认生成结果与随包文件一致，可在源码根目录用 Node.js 24 和 PowerShell 7 运行下面的只读检查。它使用同一份作品的 `work.json`、`lwn-auditorium.json` 与 `lwn-campus.json`，按书架顺序生成四个开场，逐稿比对并输出各自的编译修订。新档使用 r3，旧档按保存的修订读取，不能用同名开场顶替。

```powershell
@'
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { apocalypsePreview, apocalypseCandidate, apocalypseNext } from './packages/cooperative-rp-runtime/works/apocalypse-rebirth/lwn.mjs';
import { compileLwnWork } from './packages/cooperative-rp-runtime/lwn/work.mjs';
const ids = ['auditorium-novel-prolog', 'auditorium-rebirth-eve', 'dorm-quiet-dusk', 'lodging-night-knock'];
const versions = new Set();
for (const [suffix, create] of [['', apocalypsePreview], ['-r2', apocalypseCandidate], ['-r3', apocalypseNext]]) {
  const file = 'packages/desktop-product/lwn-shelf/apocalypse-4.0.0' + suffix + '.json';
  const rows = ids.map(id => create(id));
  assert.deepEqual(rows, JSON.parse(readFileSync(file, 'utf8')), file);
  for (const row of rows) {
    const { revision } = compileLwnWork(row.source, { ...row, experiment: 'preview' });
    assert(!versions.has(revision));
    versions.add(revision);
    console.log(file, row.workId, revision);
  }
}
'@ | node --input-type=module
if ($LASTEXITCODE) { throw '开场或存档修订不匹配' }
```

### 输出位置与其他入口

先把 RPH_STORAGE_ROOT 设置为仓外绝对目录；客户端、Windows Preview 与 Android v27 输出均使用其 builds 子目录。未配置时默认使用用户主目录下的 RPH-Storage，桌面端显式指定的盘根 RPH-Storage/builds 仍可用。Android 签名和工具从配置根下的 signing、tools 读取，不从输出位置推测签名身份。已有安装器源码和作者面板依赖分别按仓库同级 dsh-builds、dsh-product 定位；可用 RPH_INSTALLER_SOURCE、RPH_CREATOR_NODE_MODULES 指定准确供应目录，RPH_CREATOR_OUT 可指定独立编译目录。RPH_CLIENT_NODE_MODULES 可指定与桌面构建匹配的 React 依赖目录，编译解析和许可读取使用同一配置。缺少外部供件时构建失败，导出器不复制开发机依赖。

本地 LW 预览网关仅向回环地址允许无凭据请求，缺省不再发送固定 Authorization。需要鉴权时由可信调用方显式传入 apiKey；自定义非回环地址缺少凭据立即拒绝。同步与流式请求共用该规则，凭据不进入调用记录。

旧版适配器独立供件：可用 RPH_PARSE5_ROOT 指向 parse5 8.0.1 包根（仍核对关联 entities 与许可证），RPH_PNPM_ENTRY 指向 pnpm 的 Node 入口，RPH_FIGURE_SUPPLY_ROOT 指向两个原始工坊供应目录的父目录。未指定时分别沿用同级构建源、当前用户的工具缓存和系统临时目录布局。缺少冻结供件不自动更换版本。

## 公开版与旧开发环境

公开范围以三引擎、v17/v27、工坊和七组冷验为准。排除退役适配器、早期浏览器原型、旧版本工坊本机宿主与预编译镜像、旧实验的存档定位器、开发联调脚本与过期入口指南。保留工坊在用宿主、浏览器源文件、默认封面、原许可及署名；对仍在使用的共享源码照常检查，不能用产物通过代替源码审计。源码中的无参函数调用与字段引用不是明文凭据；引号内的字面量、串接、配置文本和可疑令牌照常拦截。

ST 子进程引导清单的 requires.authorityRoot 相对 st-child-bootstrap/generated 定位，不把构建人的绝对路径写进清单。构建时仍核对准确授权目录；旧记忆样例的位置可通过 RPH_MEMORY_SAMPLE_MANIFEST 指定，原字节数和摘要校验不变。

## 旧编辑器与复核记录

公开入口只从原卡格式构造空白草稿，不供应旧发行的源码提取器、受限派生算法和专属构建说明。历史调用方仍按原命名空间精确读写；发行客户端仍只走传统角色卡构造器。法律通知原样保留，不能据此引入相关实现。目录审计仅按精确路径和完整内容登记协议出处、原始通知及已核实世界样例；净室扫描对误报使用同样的版本约束，文件变更必须复审。

### MVU 固定产物核对

来源为 MagicalAstrogy/MagVarUpdate 的 d03b7dc8a6ebf9bd611c7e2dc91f3b35462deebc，本地响应去重修件见 vendor 的 UPSTREAM.md。Yarn 3.4.1 按原锁安装，webpack 生产构建由 src/main.ts 输出至 artifact，内嵌标记为 d03b7dc8+canonical-response-r1。可用同版 bundle.js.map 在本地对照：压缩第 2 行命中的 6 处，分别是 google_proxy_adapter.ts:63、142 的本地 SDK 探针（不发请求，真实调用在 236 行使用运行时输入）、provider_registry.ts:360、370、380、390 的设置可见性枚举、error_localization.ts:25 的翻译键。源码映射只作审查，不入公开树。此结论不适用于其它版本。
