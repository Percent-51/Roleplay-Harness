# 原认证连接把自家编辑交给原生owner

本供件只增加`POST /api/native-editing`，不扩`/api/multi-runtime`方法表，不把Node owner放进浏览器bundle。①entry创建实际owner并安装；③／⑥消费同一公开bootstrap与窄remote。

## 唯一wire

```js
{ action: 'read', scope }
{ action: 'save', scope, revision, changes }
// -> {ok:true,value: nativeEditingDto}
// -> {ok:false,error:{code,message,committed?,unknown?}}
```

采用`native-editing@1`的scope／revision／固定差额。`scope`和`writable`不是grant。request每次经原`connection.requestRejection`、同origin和JSON门；读取前后与commit前由host `assertAuthorized({request,scope,action,phase})`复核实际实例／登录用户／作品资格。原owner仍在自己的原CAS事务内核权限与版本。

host只将共同service的固定字段DTO返回。原Error同对象交`onDiagnostic`；公开错误使用固定message与安全码，`NATIVE_EDIT_READBACK`的`committed:true`保持。host不把普通错误标`unknown`；可信ST provider或browser remote在save运输丢回执时明确标unknown，host仅保原布尔，不自动重投save。

错误投影仅读原错误的自有data property，不执行`code/statusCode/committed/unknown` getter。非Error抛出值同样保在Node诊断中，并返回固定公开失败，不让投影再次抛错覆盖原失败。

## 可信接线

```js
const service = createNativeEditingHostService({
  instanceId,
  owners: { rph: actualRphOwner },
  editors: { sillytavern: actualStEditor },
  assertAuthorized,
  capabilities: { rph:{card:true,settings:true}, sillytavern:{card:true,settings:true} },
});
const registration = installNativeEditingHost(ctx, { enabled:true, service }, onDiagnostic);
```

owner是稳定的`readNative(scope)/commitNative({scope,expectedRevision,native})`对象，不是文件路径或测试callback。RPH同factory私有store供应`adapter.nativeEditing`原owner；其`assertAuthorized(scope)`须组合原权限与`assertNativeEditingAuthorization(scope)`，后者在本笔AsyncLocalStorage上下文中同步复核request并由实际transact调用。并发请求不共享临时request变量，函数不通过HTTP传输。ST必须接同native child的权威API／锁，不能在父进程重新创建一个CAS表；该Node上下文不冒充跨进程授权。未接实际owner的runtime能力不能填true。

ST跨进程用`editors.sillytavern={read(scope),save({scope,revision,changes})}`，直接调用已认证native child的公共DTO接口。host不从DTO重建native、不再次apply差额或创建父CAS。每笔调用前后复核本request，严格验证原DTO身份／字段／能力，原child仍核自己的真实授权／版本。同runtime不能同时配owners与editors；没有实际接口不得公告能力。

```js
// 当前entry在新usage中注入组合函数，不改旧factory缺省合同。
const nativeEditing = { instanceId, assertAuthorized(scope) {
  assertNativeEditingAuthorization(scope); // 本笔原request资格，含实际CAS时点
  return assertOriginalNativeScope(scope); // 原实例／runtime／work资格
} };
// createRphAdapter({...existingOptions,nativeEditing})返回adapter.nativeEditing。
// 不能在bootstrap中放nativeEditing、函数、store或完整native。
```

installer由主DSH同进程的`nativeEditingHost`持有，沿原`ctx.inject(['webServer','connection'])`，`webServer.register({kind:'exact',path,handler})`与`webserver/index-inject`；不沿StoryChild或profile JSON运送owner。全局`__RPH_NATIVE_EDITING__`仅含`{endpoint,instanceId,capabilities}`。缺省／enabled不为true返回null，旧入口不新增前提。

`beginRetire()`同步关闭新read/save准入。已接受操作继续沿原owner完成；`flush()`等待捕获到的同笔操作，失败保原Error。已失败save即使不再出现在pending集合，flush仍拒原Error，不把删除Promise签成已完成保存。`retire()`只有flush成功才记录closed；失败保持retiring，不dispose owner或存储，也不自动retry。

同步scope/admission门完成后，完整operation先登记pending及成功／失败收尾，再进入异步授权和原owner/editor读写。原owner在调用内重入退休时，flush也会等待该笔；不会因读取尚未返回而漏登记。

失败按本笔opaque operationId／准确scope保留，`readRecovery()`仅供可信entry读取。open态玩家明确新的同scope保存真实提交且重读成功，才结清该新操作开始之前的同scope失败；no-op或其他scope成功不核销。若已retiring，entry在pending为0后显式`resumeAdmission({request,operationId})`并重新核原scope权限，才恢复read/save准入；这不清失败、不提交数据、不自动retry。玩家下一明确保存结清后再retire。此接口不在HTTP action中，不能由renderer铸operationId恢复资格。entry之后才能卸载receiver及释放原owner；取消注册不代替持久保存。

未尝试commit的读取／字段／CAS前拒绝没有未决存储写，不进入持久失败恢复表；在途flush仍原样等待并返回该次Error。原native commit尝试后的失败及提交后重读失败才留阻断，不能把一般读取错误变成必须写卡才能退休的条件。

本供件不监听端口。实机统一UI→原host重读→重开另验；隔离NativeStore和HTTP handler测试不冒当前产品已接入。
