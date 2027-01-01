# 《榆街触觉地图工坊》｜独立作者消费件

玩家为社区展览拼装可摸读的地图节点，与制图志愿者袁禾讨论是否好辨认。程序只计算连接块和已拼装节点；能否代表真实街道、袁禾是否认可、是否安装到地图上，由现场及本人决定。

## 从同一份中文稿开始

- `content.0.1.0.md`：首版四类中文稿，开场可以拼节点，也可以先问袁禾。
- `content.0.2.0.md`：作者改版稿，把讨论重点转为转角纹理辨认，不预写袁禾的评价。
- `catalog.json`：每版准确成本、初值和程序版本。连接块为无差别标准耗材；这一个数影响还能拼哪种节点。
- `work.0.1.0.json`、`work.0.2.0.json`：由原 `author-cards.mjs export` 导出的作品。
- `entry.mjs`：静态能力加载与原游玩装配，复用原 assembly 程序、开场实见策略和只读投影；没有作品纯程序副本。

公开自动导出的事件小类目前支持「人物日程」。本稿只写袁禾在开局后十二分钟考虑去核街道图；那是她的计划，实际发生还需人物决定。普通未写处仍按现场合理演绎。

## 受信宿主只加载作品与能力

宿主已有自己的 Runtime、存储和 USER 生命周期时，先取静态输入，不调用下面会开 Runtime 的游玩入口：

```js
import { loadTactileMapEntry } from './entry.mjs';

const { work, workPrograms } = await loadTactileMapEntry({ edition: '0.1.0' });
// 将这两个准确对象交原受信宿主的 Runtime 创建接缝。
```

`loadTactileMapEntry({edition})` 只读本作导出的 Work 与原目录，调用原 `createAssemblyPrograms` 和共享开场实见策略，返回 `{work,workPrograms}`；不创建 Runtime、SQLite、backend 或 UI SDK。两版的程序 ID、版本、初值、目录、默认动作标题与原游玩入口完全一致。未知版仍抛出 `Error: 未知作者版本：<edition>`。

静态能力留在受信宿主，不发送给浏览器。准确实例、strict flags、模型用途、资源与冷续登记由①下一 USER／supplier owner接入；此加载入口不注册宿主、不授权调用，也不改变原 `openTactileMapWork` 的参数合同。

## 宿主从原 entry 装配

```js
import { openTactileMapWork } from './entry.mjs';

const game = await openTactileMapWork({
  edition: '0.1.0', backend, instanceId: 'yu-map-v01', dataRoot,
});
const outcome = await game.client.act('assemble', { recipeId: 'corner-marker' });
const turn = game.runtime.readConversation().find(row => row.requestId === outcome.requestId);
const frame = await game.display.read();
// 原正文流显示 turn.text；原面板显示 frame.stat_data。
await game.runtime.submit({ text: '袁禾，刚才那块转角标记摸起来好分辨吗？不合适就说，我们先不装。' });
await game.runtime.close();
```

`backend` 沿受管宿主注入，不在作品中配置连接、凭据或票。`dataRoot` 必须是宿主准入的绝对目录。只读面板不会叫模型；按钮仍用固定 Team，因为现场及人物判断不能由扣料替代。

当前 `assemble` 的模板标题仍为「组装维修组件」，也会进入保存的 `request.input.text`。仅把页面按钮改成「拼装转角标记」不会改变这段提交文字。可选 `actionTitle` 已有后继候选，须由宿主在下一模板批次采用，并用明确的新程序版本、新实例接入；本目录两版仍用原模板。动作继续提交原 `assemble` 和 `recipeId`，不另造动作。

首笔制作的实见采用原 `observeSharedOpening`：本稿明确两人面对无遮挡拼图桌，且只限位置、开场、时点和人物状态未变的第一次动作。后续动作不会因地点相同自动让袁禾知情。首轮没下判断时，之后问话可以继续处理同一待回应，不再扣料。

## 新版开新档，旧版保原绑定

首版 `edition: '0.1.0'` / 程序版本 `yu-tactile-0.1.0`：8 份连接块，转角标记成本 3。

改版 `edition: '0.2.0'` / 程序版本 `yu-tactile-0.2.0`：同为 8 份，粗纹转角标记成本 4，增加坡道标记。用新的 `instanceId` 开局；恢复旧档仍传旧 edition 和原 dataRoot、instanceId。不要把旧档热换到新版目录或正文。

## 已针对本作者件验证的范围

静态入口窄检验：`node --test tests/cooperative-rp-runtime/author-consumption-static-entry-0.1.test.mjs`。只核两版纯加载无 Runtime／backend／SDK构造、完整能力与原装配一致，以及原游玩入口的内存只读对照和未知版错误；不建 SQLite，不重跑以下存储与三进程矩阵。

运行仓库根目录的 `node --test tests/cooperative-rp-runtime/author-consumption-0.1.test.mjs`。测试只给模型边界注入可回放 Mock，底下用真实 SQLite，实际关闭连接后启动新 Node，核全部状态、玩家读面、正文、请求日志、原绑定和只读面板，并在新进程再续一轮。

这验证作者接法、同账、保存、冷续和改版保旧档。真实人物的自然演绎、真实客户端渲染与按钮手感，交后续受管真玩；这里没有安装 UI、付费模型调用或部署。
