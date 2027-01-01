# 原ST保存与自家字段编辑共用一个native child权威

本增量由②独占实施。`authority.mjs`在当前native child内按认证用户串行settings／card／account reset操作，成功真实写点推进按资源的opaque revision。原文件仍权威，没有第二版本库或文件hash。旧未配置入口调用原handler；新正常入口必须先由可信Node bootstrap调用`configureStEditingAuthority({instanceId,generation,assertAuthorized})`，然后载入生成的原server入口。scope不是grant，assertAuthorized核原request及准确scope。

`build-supplier.mjs`只在构建期读取显式ST1.19.0 sourceRoot，产生固定server派生源、authority、新字段router与browser基线模块的Map。原source／prepared／lib不写，运行期不project源码、不包response.end。

共同API为原登录／CSRF之后的`POST /api/native-editing/read`及`/save`，返回`native-editing@1`。卡read／commit沿原readCharacterData／writeCharacterData；settings沿原JSON和atomic writer。原stock路由也进入同锁，整个handler Promise结清才释放。writer真实成功点登记；卡rename/delete/duplicate、settings restore以及users-private两reset链的删除／content重建成功点另登记。原catch／false保留，新路径观察同一Error，不将HTTP200冒充提交。

DTO commit将本笔冻结scope与准确资源放入原AsyncLocalStorage context；原异步image处理结束后、atomic写之前再次核授权与身份，撤权不落盘。commit重读异步返回后再核同身份；若已有真实提交才发生权限／IO错误，以本authority私有WeakSet记真实提交事实并重抛同一个原Error，不回滚或重试。`authority.isCommittedFailure(error)`及可信已配置模块的`isStCommittedFailure(error)`读取该事实，不依赖改写Error。可写own data上的旧`committed:true`外观保留；冻结／不可扩展／accessor对象不改、不执行getter或setter。旧stock原权限合同不加这个DTO门。

原account reset的recursive rm若拒绝，可能已删除部分文件。R3只在该rm自身catch使本account旧revision失效，再把原Error交回原handler的500响应；失效不是删除成功，不登记commit或添加`committed`。即便没有观察到删除也须重新读回；原密码／code／限流门未进入rm时不失效。rm成功仍只登记一次原account reset，已有数据缺失照原ENOENT返回，不由旧DTO重建。

R4原router向共同service透传owner元数据，公开失败回执由service／authority的`isCommittedFailure`投影。提交已完成后共同service自己的后继重读失败由其同寿命元数据保；固定供树必须包含同版`service.mjs`及`failure-outcome.mjs`。原Error／原code／原message保，不以TypeError替换冻结IO错误，不因公开提交事实二次Save。

stock正常CAS通过`X-ST-Native-Revision`。settings／card get返回该资源revision；旧无header调用保持原语义，成功写使新编辑旧见证失效。当前`stockUiCas:false`：原stock编辑器还未捕获/发送基线，可信bootstrap必须保持`stockCas:false`，不能靠打开服务端门让旧浏览器保存失效。browser模块供明确DTO字段读／保存和原preset应用函数，预设函数仍需准确原document与真实保存owner，能力`presetSelection:false`。新接口不默认启任何卡、模型或Regex许可。

## 接线与验证

父／①需把可信实例配置装入**同native child**，并让正常distribution构建消费供件。原argv／auth／CSRF不改变；不能由HTTP参数configure实例。固定browser同版资源可供③／⑥消费，世界书深度和oai当前源门沿父共享DTO。

验证只用isolated fixture：原card edit-attribute／settings handler、原serializer和真实文件，两个竞争保存场、原IO Error、partial commit、旧caller无配置及生成AST闭包。208MB／stack8。实机原stock UI、正常安装与跨进程cold另交父，不用callback模拟签接通。
