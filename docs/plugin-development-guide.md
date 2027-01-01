# 在本地做一个 RPH 插件

先从消息整理开始。只需一个目录、两个 UTF-8 文件，安装时不会执行代码。以下两个完整例子来自本仓 `packages/local-plugins/examples/`（AGPL-3.0）。部署时使用项目配套的 Node.js 24 和本地 QuickJS 运行资源，无需注册在线服务。

## 例一：整理消息末尾空格

新建 `tidy-message/`，其中 `plugin.json` 写明要读取和修改消息：

```json
{
  "id": "tidy-message", "name": "消息末尾空白整理", "version": "1.0.0",
  "capabilities": ["message.postprocess"],
  "permissions": ["messages.read", "messages.write"], "entry": "index.js"
}
```

同目录 `index.js` 注册一个函数。保留其他字段，只改显示文字：

```js
api.messages.postprocess(message => ({ ...message, text: message.text.trimEnd() }));
api.log('info', '消息处理器已注册');
```

### 把这两个文件打成 ZIP

在仓库根目录打开 PowerShell 7。下例打包自带样板；如果刚才自己建了目录，把 `$src` 换成你的目录。保存文件时选 UTF-8 无 BOM，注意不要多出 `.txt` 扩展名。

```powershell
$src = 'packages/local-plugins/examples/tidy-message'
$zip = Join-Path $env:TEMP ('tidy-message-' + [guid]::NewGuid() + '.zip')
Compress-Archive -LiteralPath "$src/plugin.json","$src/index.js" -DestinationPath $zip
$zip
```

打开 ZIP 应直接看到 `plugin.json` 和 `index.js`，也可把它们一起放在唯一一层外目录。包裹目录旁不要有其他文件。用普通单卷 ZIP（存储或 Deflate），不用加密、ZIP64、链接或自解压包。路径用 `/`，推荐 ASCII 文件名，非 ASCII 名须标 UTF-8；大小写不同也不能重名。上限：压缩包 64 MiB、单文件 16 MiB、清单 64 KiB、展开合计 128 MiB、4,096 项，单项展开与压缩体积比不超过 100:1。

### 在 Windows 或 Android 安装

- **Windows**：进入插件页，点「导入本地插件（ZIP）」，在文件选择器中打开上面打印的 `$zip` 路径。
- **Android**：把同一份 ZIP 放入手机的「下载」目录，不解压。进入「插件中心」→「导入插件 ZIP」，在系统文件选择器中选它。回到「第三方本地插件」查看结果，必要时点「刷新」。

两端安装后都默认停用。核对插件来源、名称、版本和权限：本例只读消息和改显示文字。Windows 点「我已了解权限影响，确认启用」，Android 点「确认启用」。如果多出权限，选「暂不启用」。

新消息经过此插件时只去掉末尾空白。停用后试下一条，不会回改旧消息。换版本前先确认旧包和用户数据可恢复，然后停用、卸载、重新导入并确认。

只有开放了本地插件通道的宿主才显示导入按钮。没有安装确认回执时先刷新列表核对 ID，不要反复上传。两个设备各自安装、各自确认；下面的命令行用独立测试库存，不会替客户端启用插件。

### 用命令行看清空格变化

沿用上面的 PowerShell 窗口。也可以把 `install $zip` 换成 `install $src` 直接测试目录。不要把库存放在导入目录里面。

```powershell
$env:RPH_PLUGINS = 'on'
$dir = Join-Path $env:TEMP ('rph-plugins-' + [guid]::NewGuid())
node tools/local-plugins.mjs --directory $dir install $zip
node tools/local-plugins.mjs --directory $dir list
# 核对权限后再启用
node tools/local-plugins.mjs --directory $dir enable tidy-message
node tools/local-plugins.mjs --directory $dir postprocess '{"text":"早安   "}'
node tools/local-plugins.mjs --directory $dir disable tidy-message
node tools/local-plugins.mjs --directory $dir postprocess '{"text":"早安   "}'
node tools/local-plugins.mjs --directory $dir uninstall tidy-message
```

启用后 `message.text` 是 `早安`。停用后再试，末尾空格会保留。卸载先停用，再把库存副本移到 `disabled/`，保留用户数据和原始导入目录。CLI 的 JSON 结果在标准输出，日志在标准错误。

## 例二：读取自己的场景变量

`scene-variables/plugin.json`：

```json
{
  "id": "scene-variables", "name": "场景变量", "version": "1.0.0",
  "capabilities": ["variables.provide"],
  "permissions": ["variables.provide", "variables.read"], "entry": "index.js"
}
```

`scene-variables/index.js`：

```js
api.variables.provide(() => {
  const current = api.variables.read();
  return { scene: current.scene ?? '未命名场景', provider: 'scene-variables' };
});
api.log('info', '变量提供者已注册');
```

```powershell
node tools/local-plugins.mjs --directory $dir install packages/local-plugins/examples/scene-variables
node tools/local-plugins.mjs --directory $dir enable scene-variables
node tools/local-plugins.mjs --directory $dir variables '{"scene-variables":{"scene":"渡口"}}'
```

`providers["scene-variables"].scene` 应为 `渡口`。不传场景时才得到 `未命名场景`。`namespaces` 默认只有插件 ID；确需其他空间时，在清单中列出完整的非空数组并让用户重新授权。只有变量提供者回调执行期间可以调用 `read()`，不需要读取时删掉 `variables.read`，也别调用它。

## 一条命令验证四份样板

仓库根目录执行 `node --test tests/local-plugins/zip-examples.test.mjs`。需要 Node.js 24，另用 Python 3 标准库打包（Windows 使用 `py -3`，其他系统使用 `python3`）。每个样板从空目录复制两份源文件，打 ZIP、安装、核对权限、启用、实际调用、停用、确认效果消失、卸载并比对归档。测试使用独立临时目录，结束自动清理。

| 样板 | 启用后应看到的结果 |
|---|---|
| `tidy-message` | 去除消息尾空格，其余字段保留 |
| `scene-variables` | 从自己的命名空间读到「桥头」 |
| `scene-audio` | 「推开门，午后阳光洒在桌上」选中日常配乐和开门音效 ID，不启动播放器 |
| `image-prompt-anime` | 生成含「船已靠岸」和「船主」的提示词，只返回文本 |

## 清单与沙盒

六个字段必填，仅允许额外声明 `namespaces`。`id` 以小写字母或数字开头，后续可用小写字母、数字、点、下划线和短横线，不用系统保留名、`disabled` 或原型保留键。`name` 为展示名，`version` 用 SemVer，`entry` 是包内相对 `.js` 路径，子目录用 `/`。`capabilities` 与 `permissions` 是不重复的数组。组合能力时合并权限，不要额外申请无关权限。

| 能力 | 必需权限 | 作用 |
|---|---|---|
| `message.postprocess` | `messages.read`, `messages.write` | 处理消息显示 |
| `variables.provide` | `variables.provide` | 提供变量，可另申请 `variables.read` |
| `generation.before` | `prompts.write` | 写入带插件来源的生成片段 |
| `event.message` / `event.settlement` / `event.save` | 对应 `events.message` / `events.settlement` / `events.save` | 接收消息、结算或保存通知 |
| `audio.select` | `messages.read`, `audio.library.read`, `audio.play` | 选择本地声音 |
| `translation.project` | `messages.read`, `translations.write` | 生成翻译投影 |
| `image.prompt` | `messages.read` | 组合图像提示词 |

每项能力注册一次。QuickJS 默认每次执行 200 ms、内存 32 MiB；只使用注入的 `api` 和 JSON 数据，没有 Node 文件、网络、DOM 或宿主对象。把依赖打进一个入口，不从外网加载脚本。回调异常或超时会停掉出错的实例，其他插件继续。日志不要包含私人正文或凭据。

## 宿主接线与排错

从 `packages/local-plugins/market.mjs` 创建一个 `await createLocalPluginMarket({dataRoot,enabled:true})`，由本机文件选择器交 `market.install(source)`。用 `await market.listPublic()` 展示无本机路径的摘要，记录对应行的 `review`。用户确认后调用 `await market.enable(id, review)`；旧 CLI 的 `enable(id)` 表示直接确认当前声明。停用、卸载分别调用 `disable(id)`、`uninstall(id)`，退出时 `await market.close()`。不要把含本地路径的原始管理结果或异常原文直接转给页面。

### 按错误码排查

先看 `stage` 确认是导入、启用还是某个回调失败，再看 `code`。启用失败时还要展开 `errors`；库存显示 `failed` 时，先停用再排查，不要清空整个库存。以下是本地市场、装载器、运行时、命令行和 ZIP 读取器定义的错误，宿主文件系统也可能直接返回系统错误码。

| 错误码 | 先做什么 |
|---|---|
| `PLUGIN_DIRECTORY_REQUIRED` / `PLUGIN_DIRECTORY_ERROR` | 提供独立的 `dataRoot` 或 `directory`，确认目录可读写。 |
| `PLUGIN_MARKET_DISABLED` / `PLUGIN_MARKET_CLOSED` / `PLUGIN_HOST_CLOSED` | CLI 检查 `RPH_PLUGINS=on`；已经关闭的实例需要重新创建。 |
| `PLUGIN_MARKET_STATE` | 启用记录损坏。退出宿主，保留 `.market-state.json`，核对 `.previous` 和备份的授权时间，勿直接恢复旧授权。 |
| `PLUGIN_MARKET_ID` / `PLUGIN_DUPLICATE_ID` / `PLUGIN_MARKET_CONFLICT` | ID 要与库存目录相符且唯一，不能用保留名。已有版本不能直接覆盖。 |
| `PLUGIN_NOT_INSTALLED` / `PLUGIN_NOT_LOADED` | 刷新本机库存；已安装但未启用或加载失败时检查相应 ID 和启用日志。 |
| `PLUGIN_PACKAGE_INVALID` / `PLUGIN_PACKAGE_PATH` | 检查 ZIP 层级、后缀、相对路径、链接和目录包含关系。 |
| `PLUGIN_MANIFEST_INVALID` | 核对 JSON 语法、六个必填字段、版本、权限组合、入口和体积。 |
| `ZIP_INPUT` / `PORTABLE_ENCODING` | 交给读取器的是 ZIP 字节；非 ASCII 名用 UTF-8 重新打包。 |
| `ZIP_PATH` / `ZIP_UNSUPPORTED` | 去掉路径冲突和特殊文件，使用上面的单卷 ZIP 格式。 |
| `ZIP_LIMIT` | 对照体积、个数与压缩比上限，移除不需要的资源；目录导入也有限额。 |
| `ZIP_STRUCTURE` / `ZIP_DEFLATE` / `ZIP_INTEGRITY` | 文件可能没传完或压缩数据损坏。从原目录重新打包、传输，别改后缀冒充 ZIP。 |
| `PLUGIN_REVIEW_CHANGED` / `PLUGIN_PERMISSION_DENIED` | 刷新后重新展示和确认当前清单，不复用旧授权。 |
| `PLUGIN_CAPABILITY_DENIED` / `PLUGIN_REGISTRATION_INVALID` | 逐一对照声明和 `api` 调用；每项注册一个函数，事件名要匹配。 |
| `PLUGIN_NAMESPACE_DENIED` / `PLUGIN_VARIABLE_CONTEXT` | 在变量提供者回调内，仅读取已确认的命名空间。 |
| `PLUGIN_JSON_INVALID` / `PLUGIN_RESULT_INVALID` | 输入输出用普通 JSON；消息返回含字符串 `text` 的对象，不传函数、非有限数或保留字段。 |
| `PLUGIN_PROMPT_LIMIT` | 缩短生成片段。含来源标签在内，单插件最多 4,096、合计 8,192 个 JS 字符串长度单位。 |
| `PLUGIN_TIMEOUT` / `PLUGIN_ASYNC_PENDING` | 缩小单次工作量；异步回调须在沙盒内结算，不能等待外部任务。 |
| `PLUGIN_ENABLE_FAILED` / `PLUGIN_LOAD_ERROR` / `PLUGIN_RUNTIME_ERROR` | 查看子错误，检查入口语法、返回值和内存占用。损坏的已登记插件仍可停用、归档。 |
| `PLUGIN_MARKET_ERROR` / `PLUGIN_HOST_ERROR` / `PLUGIN_FLOW_ERROR` | 查看同一阶段的底层错误和数据目录状态。报告问题时附插件版本、阶段和错误码，去掉敏感内容。 |
| `PLUGIN_CLI_USAGE` / `PLUGIN_CLI_ERROR` | 核对参数顺序、JSON 引号及标准错误输出。 |
| `ENOENT` / `EACCES` / `EPERM` / `ENOSPC` | 分别检查缺失的入口文件、目录权限或占用、可用磁盘空间。 |
