# ST原操作共享account owner，不新增保存库

本模块只扩展同child既有`createStEditingAuthority`。settings使用原`readNative/commitNative`；独立worldbook/preset文件使用原account队列及`capturePathWitness/invalidatePathWitness/recordPathCommitted`，不用settings revision冒文件版本。

SCOPED Regex使用`{kind:'card',workId:'准确头像.png'}`与原card scope；reader直接消费同版`readCharacterData`，writer直接调用同版`writeCharacterData`，保原PNG序列化、缓存、未知字段与错误。卡资源不映射为settings scope，也不授予Regex执行许可。

PRESET Regex使用`commitCapturedResourcesInOrder(request,{scope,resources:[{scope:settingsScope,capture:settingsCapture,native:nextSettings},{scope:settingsScope,capture:presetCapture,native:nextPreset}]})`。外层scope核整操作权限，每条scope核自己的已捕获资源；同原account锁内先核全部witness和writer/reader，再按给定顺序执行原settings保存、原preset保存。第二写失败保第一真实commit及同Error，不回滚或自动重写。`readCommittedFailureResources(error)`只供可信Node读取本笔已提交资源的类型/身份，不输出路径或原内容。

`createStNativeOperationReaders({readWorldInfoFile,readCharacterData})`接受同版原PNG reader；`createOriginalStOperationWriter({kind:'card',handler:writeCharacterData})`消费原四参数PNG writer，不伪造HTTP成功。未供原PNG reader时card能力保持不可用，其余旧reader/writer合同不变。

## 可信Node接口

```js
const authority = createStNativeOperationAuthority({
  editingAuthority, instanceId, generation,
  assertAuthorized: ({request,scope,resource,phase}) => /* 原权限同步核 */,
  readers: { settings, worldbook, preset },
  writers: { settings, worldbook, preset },
});
const capture = await authority.captureResource(request, {
  scope, resource:{kind:'worldbook',name:'准确原书名'},
});
await authority.commitResource(request,{scope,capture,native:nextCompleteBook});
```

capture为私有对象，只由本authority产生。公开catalog不得输出resource/path/native或capture。settings scope仍workId/sessionId为null；卡目标需父操作owner另核真实卡权限。worldbook/preset权限由`assertAuthorized`逐资源核，原认证request.user与instance/generation由既有authority核。

readers接受`(request,resource)`，返回完整原native；writers接受`(request,native,resource)`，只调用同原writer。settings writer须原`recordCommitted('settings')`；worldbook/preset writer须本模块`recordFileCommitted(request,absoluteTarget)`。函数resolve/HTTP200不算提交，缺真实record拒绝。提交后重读失败保同Error，私有`isCommittedFailure`记录真实已提交事实，不修改冻结Error。

`createStNativeOperationReaders({readWorldInfoFile})`消费准确fixed原worldbook reader，settings/preset读原认证用户目录完整JSON。`listStApprovedOperationResources(request,{worldbookNames,presets:[{apiId,name}]})`只核trusted Node已批准列表与准确文件存在，不从HTTP名称遍历整个目录。capture跨同用户新IncomingMessage可用；`capture.witness.assertCurrent(request)`或`authority.assertResourceCurrent(request,{scope,capture})`必须传本次真实认证request，旧request不授后继资格。

`projectStOperationWorldbook/projectStOperationPresets`是构建期函数：输入完整准确旧源＋parser，返回完整新body/routes。原handler内容仅增加真实写后record和原读写account包装，并公开trusted direct handler供same-child操作调用。无配置时wrapper直接走原handler，不改旧caller语义。源码不在启动时改写。

`createOriginalStOperationWriter({handler})`调用构建期已公开原handler，以本次认证request和原body形状运行，核原response错误；依实际record证明提交。父构建消费者必须同时供应新runtime模块和生成endpoint bodies，再在同child可信bootstrap配置`configureStNativeOperationAuthority`；只放文件不代表已经接线。

新准入在beginRetire同步关闭；flush等待全部accepted read/commit，再保原首Error。失败保retiring，不自动二写；明确清退重试只再次排空，不重做原操作。

### child接受操作与account排空使用同一私有lease

child必须在首次异步前调用`authority.createDrainLease()`，然后以`lease.run(() => 原完整read/operate Promise)`执行整笔操作。`createDrainLease`仅open可调用；lease不输出JSON、不能移交其它child。child的beginRetire同步调用account.beginRetire，外部新stock route和新lease即拒；原已accepted lease内后续capture/commit继续同原权限/CAS核，未放宽retiring。

`run`仅可调用一次，Promise终态自动关闭lease；`close()`幂等，可在child finally补调用。早期close让尚未执行的callback拒绝；已经运行的callback仍排到真实终态，但close后不得新增内部capture/commit。account.flush/retire同时等所有已发lease和accepted内部操作，因此lease挂起期间不能提前关闭account。lease本身不持原account锁跨browser await。
