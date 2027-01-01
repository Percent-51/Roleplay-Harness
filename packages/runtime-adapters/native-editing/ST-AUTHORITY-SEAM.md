# ST编辑权威放在原native child；浏览器mutex和HTTP200不能代替CAS

## 选择一处原资源owner，不另建设置／卡版本库

推荐在正常发行构建期，为原ST native child供一个`native-editing-authority`模块，并把原settings／characters读写接到该模块。自家编辑API也复用同一实例。当前父模块`createScopedNativeEditingOwner`只是可信读写注入边界；把它接到先GET再POST的`NativeApi`，不能获得并发保护。

两路保存必须在**同一native进程、同一资源锁**内完成“核版本→读取原完整对象→应用差额→原serializer／原atomic writer→重读”。revision使用当前native child代际＋内存单调提交序号形成opaque值，不用文件hash、mtime或另存版本库。重启后旧revision失效，先重读；原卡和settings文件仍是唯一数据权威。

原省略新能力的dev入口保持旧合同。正常产品显式启用共同编辑后，原浏览器保存也携带从原读取取得的expectedRevision；不能一边宣称两路CAS，一边允许正常stock编辑始终无版本覆盖。旧未启用的caller无需新grant或revision；其成功写仍须使已有新编辑见证失效。

## 当前源码已经提供什么，缺什么

| 接点 | 实际行为与使用含义 |
| --- | --- |
| `packages/runtime-adapters/sillytavern/index.mjs` | `beforeProxy`保护active document／token／revoking；它保护页面寿命，不保护卡或settings编辑版本。`importCard`仍经原NativeApi；不应绕过新资源owner |
| `managed-service.mjs` | `inflight`＋`drainDocument`等待已接受native写，不是资源锁。native child由准确distributionRoot启动；只在此proxy加锁不能覆盖child内部或原读取→写入窗口 |
| `native-api.mjs` | POST使用原CSRF/cookie并核HTTP／JSON error；无revision，而且只返回JSON。新的可信editing reader须取得原权威revision，不能从JSON内容猜造 |
| 原`src/endpoints/settings.js:206–216` | `/save`同步atomic写完整request.body，无CAS。catch将原err发回，未显式500；原browser只检查HTTP ok，不能据其resolve签持久成功 |
| 原`src/endpoints/characters.js:181–264` | `readCharacterData`有cache与异步读取；`writeCharacterData`负责cache失效／原图解析／serializer／atomic写，但catch后返回false。新owner必须核这个返回及原重读，不能把route HTTP200当采用 |
| 原`characters.js:1193–1233` | `/edit-attribute`先await读，后同时写root/data明确字段，整个读改写无资源锁。仅锁writer会保留lost update窗口 |
| 原`public/script.js:8051–8116` | saveSettings组装原完整已知payload、异步压缩／fetch／event，并记录失败；不是共享settings mutex。保存成功后只把payload留内存，没有权威revision |
| 原`public/scripts/util/SimpleMutex.js` | busy时直接return，供reload/chat防重入；不排队，不用于保存，也不覆盖native进程 |

原资源路径由已认证`request.user.directories`解析，不接受UI提供磁盘路径／user handle。settings按该用户root；card按原校验后的avatar identity。rename同时锁原／目标，delete、duplicate、import、merge与普通edit均须更新准确资源见证，不能仅补edit-attribute而遗漏原chat-pointer写入。

## 原字段缺陷已交父并修复

取证时父`fields.mjs`的ST `worldbookDepth`指root `world_info_depth`。原`script.js:8080`保存的是`world_info_settings:getWorldInfoSettings()`；`world-info.js:795–812`返回nested对象，`script.js:8013`明确调用`setWorldInfoSettings(settings.world_info_settings ?? settings,data)`。存在nested值时，修改root不会被原宿主采用。

父已改映射为`['world_info_settings','world_info_depth']`并同步doc，直属`st-original-worldinfo-settings.test`使用原script调用／原setWorldInfoSettings片段重读，1/1、exit0、87.3462ms，root99和unknown保持。这里采用父有效结果，没有重测。历史root仅在nested缺省时作为原load fallback，不能静默替换原结构；需要保历史读法时应明确来源，并沿原设置保存转入当前nested形状。

### oai字段的当前API门

原`script.js:7994–8007`载入`main_api`：缺省走kobold，旧poe迁openai；生成链只在`main_api==='openai'`消费当前oai参数。原`openai.js:1720–1785`的`getChatCompletionModel`再按`oai_settings.chat_completion_source`选实际provider-specific model，makersuite对应google_model、deepseek对应deepseek_model等，不能把openai_model当所有来源的当前模型。

第一统一字段适配只在**完整native.main_api明确openai且oai_settings为非数组对象**时公告oai模型／temperature／context／maxTokens／stream可写；原owner仍可进一步字段gate收窄。缺main_api是不能判断当前源，不默认开能力；旧poe转换沿原loader／真实owner，pure adapter不猜迁移。非openai时已保存oai字段可读但标不可写，worldbookDepth不受此API门限制。provider-specific模型字段表示各provider保存选择，不自动改当前source或取key；activeModel如需统一展示，另从原getChatCompletionModel结果读取。

## 最小可消费权威接口

以下是实施建议，当前没有已经接通的server API：

```js
// native child内；scope由原认证＋准确instance绑定解析，UI不传路径。
readResource(scope) // -> {revision,native,capabilities}
commitResource({scope,expectedRevision,native})
// 同资源锁内核版本并原保存；成功后重读，返回权威revision/native。
runOriginalMutation(scope, operation, {expectedRevision})
// 包住原route的整个read/modify/write，而不只包atomic writer。
```

新native-editing服务调用readResource／commitResource。原stock route的JSON／状态主体保留，正常显式用法通过固定header携带revision／返回新revision；敏感native完整对象只在可信服务间流动，自家UI仍仅收到现`native-editing@1`字段DTO。新路径保存原IO Error对象于native内部，外部边界序列化code/message并保cause关联；不把旧false、空JSON或HTTP200转为success。

资源锁队列必须在失败后释放，成功阶段不重复；CAS拒绝不调用serializer。普通旧写可以沿原无expectedRevision语义，但成功时推进见证，后继新save拒其旧revision。正常stock编辑开启时需在读取／打开编辑器捕获本次基线，不能在点击保存前临时获取“最新revision”掩盖陈旧编辑。

### 可执行的最小完整接法

1. 新authority是native child内的一个实例：settings锁按认证用户，card锁先按认证用户的**角色目录**串行；revision仍按准确settings／avatar维护。角色目录锁能原子处理rename的旧／新名字与duplicate命名分配，不需要一开始设计多锁排序。不同用户、settings与卡不共锁。
2. 在正常派生`server-main/server-startup`初始化后，把authority放入可信app局部依赖；原登录／CSRF／user解析仍先执行。新editing路由用原认证request解析scope，再调用authority。模块不接外部任意目录。
3. 构建期将原相关route handler提为具名函数，route显式调用`authority.runOriginalMutation(request, () => originalHandler(request,response))`；省略authority走原handler。锁覆盖原handler**全Promise**，不在response.close／HTTP断连时提前释放，不改`response.end`或遍历Express栈。settings的save／restore-snapshot；characters的create／rename／edit／edit-avatar／edit-attribute／merge-attributes／delete／import／duplicate完整纳入。新editing card read与原get／all需要同目录锁形成完整读取；export不改数据可按原独立路径。
4. `writeCharacterData`唯一atomic写点后通知`recordCommitted(request, avatar)`；原catch同时给authority`recordFailure(request, originalError)`，原日志与false返回保。settings atomic写后同样通知；旧save catch响应仍原合同，新editing operation可取原Error并拒。rename旧卡unlink、delete unlink、duplicate copy以及settings restore复制绕过上述writer，须在原FS操作成功的准确点登记，不能只在HTTP200时登记。即使后续聊天目录失败而route500，已经成功的卡写也要使见证失效。
5. stock settings读取返回权威revision固定header；新正常browser save保原payload并附基线。卡编辑打开时由原get响应捕获该avatar revision，之后原edit保存附同基线。旧文档未启editing时无header仍旧用法，但writer登记继续生效。固定browser显式启用时缺基线拒保存并保草稿，不自动先读最新版本再覆盖。
6. 新commit在锁内读取完整文件与未知字段，核expectedRevision，沿原serializer／atomic writer提交，再读回。原PNG缓存必须沿原失效路径，不用新的平行缓存；settings读完整原JSON，不从browser有限payload重建。原resource owner已有适配只能用这些真实方法，纯callback假实现不能称接通。

stock settings自身的已知payload原行为与自家字段差额不能混称“都无损”：原`saveSettings`只枚举已知root，正常新分支需从已捕获的完整settings基线保留未知root，再覆盖原已知payload；对被原loader重建的嵌套对象也核未知字段是否留在内存。若不能证明保留，界面只提交明确可编辑字段差额到authority，不把旧有限payload当完整native。旧未启入口仍原原样保存，不以新增未知字段处理改其历史含义。

此接法只新增一个权威对象及几个确定的直接调用，不需要原路由服务Proxy，也不需要第二版本存储。authority的精确写失败保存随操作释放；新错误回执引用本笔，不能被下一原请求覆盖。

## 预设是实际应用动作，不是文件名patch

原`public/scripts/preset-manager.js:415–423`的`PresetManager.selectPreset(value)`触发原change；openai会await `getPresetApplicationPromise()`。原`openai.js:5004–5040`的应用Promise覆盖异步预设内容载入，实际更新oai_settings并走原保存；只改`preset_settings_openai`名字不会应用完整参数。

新`selectPreset`能力应在当前准确native document调用原`getPresetManager(apiId).findPreset(name)`→`await selectPreset(value)`→原settings保存完成＋权威重读核验。固定浏览器执行模块供该显式方法，不从Node模拟预设字段；同document被退休则原动作拒绝并保已完成阶段。`src/endpoints/presets.js`的save/delete/restore管理预设文件，不等于选择当前运行预设。当前DTO继续`selectPreset:false`，直到这个原动作和receipt接通。

Scoped Regex仍原`checkCharEmbeddedRegexScripts`／官方Popup→`allowScopedScripts`，settings字段编辑不铸单卡许可；不全grant，也不将Helper许可代Regex。card规则和global设置scope继续分开。

## 静态供源路线与跨owner决定

当前`installation/build-fixed-execution-source.mjs`只收固定browser执行树，`stockNames`为public源码，不供native server模块。`fixed-execution-service.mjs`已经按manifest静态供bytes，保原授权回调，不需再加response.end Proxy或运行时projector。

新增authority与相邻server route差额应在**构建期**物化到正常ST distribution target，保1.19.0来源／AGPL-3.0许可与派生清单；原server-startup在登录／CSRF／user解析后接共同resource owner。browser对应基线捕获／header／原动作接口也构建期进入同版固定树。现役prepared／lib／上游原目录不原位改，不启动时写树。

父已收到①采用共同DTO／CAS归②。②可继续实现上述完整authority、原routes与browser供源；③／⑥只消费共同DTO，不触原文件。实际跨owner接点剩正常安装ST distribution构建消费者纳入同版native派生树，及真实instance→认证user资源scope映射／共同DTO HTTP托管入口。固定树profile必须显式启editing，旧省略fixed/nativeEditing用法不增加新前提。

## 两个关键race与原错误oracle

1. **异步card lost update**：原edit-attribute以A进入锁后defer图解析／写；另一原rename或自家description持A提交，必须仍等待而不能先写。释放第一笔成功后，第二笔A成为旧基线，应CAS拒且不覆盖第一结果；root/data被改字段同步，其他unknown／image／chat pointer保持。修前／仅锁write函数的候选会让第二笔先提交，再被第一笔旧读覆盖，应保红。另从B已提交后才进入的旧A也直接拒。
2. **stock settings旧编辑覆盖自家save**：原stock读取revision A并打开编辑，自家字段save提交B；stock随后用A保存。正常显式分支必须拒A、保草稿，不能在提交前补取B伪合法。反方向原stock成功后，自家A也须拒。原旧缺省caller仍原合同，但其成功commit使A失效；A→B→A不能复活旧见证。

原IO／serializer false／提交后读回不采用／body断连应另核：原Error不换成成功、没有自动retry，已提交但receipt丢失保本笔身份与真实store结果，不再发一次save。`saveSettings`原日志resolve和`writeCharacterData`false必须在新权威路径被明确观测；不能改旧catch然后把原接口错误合同隐藏。

本件只读源判断与接口建议，没有执行server／模型／Page／用户盘或测试；基础原PNG与NativeStore有效往返证据复用，不由本件补签真实CAS接合。
