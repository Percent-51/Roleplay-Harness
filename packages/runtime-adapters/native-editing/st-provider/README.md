# Host把字段差额交同ST child，不取完整native

`createStNativeEditingProvider({api,instanceId,assertAuthorized})`使用当前已认证`NativeApi`的原CSRF／cookie／fetch供应，调用child内部`/api/native-editing/read|save`。①同child可信configure与新固定server源接通后才供此provider；旧child没有接口时明确失败，不fallback原全量settings或角色JSON保存。

此对象只有`read(scope)`／`save({scope,revision,changes})`并返回共同DTO，供主host `editors.sillytavern`。它不实现`readNative/commitNative`，不在父进程建立第二CAS表，不从DTO重建原卡。原child authority在同写锁内核revision／原授权／实际提交；父再次核当前scope和权限，scope非grant。

通过原api对象使用凭据机制，不读取用户配置或把token放DTO／bootstrap。新HTTP错误保child序列化code/message/committed。保存派发后网络／JSON回执失败明确`unknown:true`，不签未提交、不自动重投；原业务失败不是unknown。成功DTO的新revision确认提交；no-op回执revision未变，随后失去资格仍不冒签提交或运输unknown。缺同child真实映射时不要公告ST能力true。

主浏览器只调用精确`POST /api/native-editing`的扁平action信封；此内侧两路径不替代主receiver。host诊断留原Error，公开回复使用固定安全message，committed／unknown分别保留。

## 原adapter的私有NativeApi由构建期接头供应

`supplyStNativeEditingProviderSource({source,providerImport})`对准确原factory生成固定执行源码，不改canonical、运行期投影或启动写树。新usage为`nativeEditing:{instanceId,assertAuthorized}`；省略时原factory不增加`nativeEditing`属性。配置错误在启动前拒绝。

显式配置后，Node-only `adapter.nativeEditing`只有`read/save`。每笔先核原service ready并取当前factory私有`api`，再交同child DTO接口；stop后的旧对象拒`ST_NOT_RUNNING`，再次正常start后使用新api，不缓存旧cookie或token。权限函数由主host本笔上下文复核；child仍独立核原认证用户与同代scope，父ALS不跨进程伪共享。

`createStNativeEditingAccessor({getApi,instanceId,assertAuthorized})`返回稳定Node对象；另含只读失败结局方法`isCommittedFailure/isUnknownFailure`。私有WeakSet聚合同笔provider结局，冻结Error保原identity，不调用getter、不靠给Error强写字段。host消费这些方法投影固定布尔，函数不进bootstrap。

①entry在主receiver挂载前完成原adapter.start与同child authority可信配置；主host接`editors.sillytavern`。没有新child真实配置时不能公告能力true。本接头不修改ManagedService启动参数、child权限配置或旧stock入口，固定distribution供件与原child启动装配由真实消费者接通。
