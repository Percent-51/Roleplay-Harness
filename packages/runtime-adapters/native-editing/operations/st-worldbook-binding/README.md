# ST全局世界书绑定：原动作与独立条目分开

正式模块及直接`st-owner/st-browser/st-account`调用者已推广。`source-build.mjs`仅在构建期对明确完整输入生成有限差额，不修改290冻结输入、vendor、R8或用户数据。既有累计供件仍独立冻结，后继消费者不能从旧全图覆盖其它owner的新差额。

`worldbook-global-binding`复用`setWorldbookEnabled`，仅准确settings scope。stored表示原现代`world_info_settings.world_info.globalSelect`；effective仅当前原文档全局选择，不能表示触发。独立`worldbook-entry`只给stored，称“条目开关”。旧字段read/save、独立entry writer及未配置operation caller保原合同。

真实文档与原账号均明确批准绑定能力时才开放：文件编辑列表不是绑定许可。目录见证绑定settings、准确书资源和原文档选择。现代数组缺失或legacy形状不当空数组迁移；先由原宿主保存其原迁移结果再读目录。

新显式动作在原`onWorldInfoChange`的on/off分支使用私有精确name/option brand，支持逗号和大小写不同名；只更新原Select2显示并发原`WORLDINFO_SETTINGS_UPDATED`，不模拟pointer全change。原slash/pointer仍执行原输入解析与完整change。精确动作保其它已选书和原数组顺序。

原WI延迟保存只有在本显式上下文内收编为可等待的一笔原callback：`Object.assign(world_info,{globalSelect:selected_world_info})`后原`saveSettings`交已有settings collector。操作外timer保留；已有WI timer/pending或原settings pending先拒，不取消timer。原事件listener吞错语义保，显式操作等待其原Promise结清后才提交。

Node不持account mutex跨browser RPC。提交时以本笔原settings capture/CAS克隆完整原数据，仅patch准确globalSelect；其他书、秘密字段、缺省与未知结构保。browser另核本笔完整原payload除该数组无变化。无二提交、自动重试或错误回滚；冻结Error及committed/applied/unknown由原私有outcome分账。真实browser registrar未接不启能力。

同account原`commitResource`可选私有`assertBeforeWrite`在mutex内、实际writer前同步核binding/书/document。只有trusted operation闭包传该函数；不得HTTP/JSON输送。拒异步guard，旧省略caller保持。排队期间撤绑定权限不能借settings权限继续写。

固定consumer使用真实stock `loadWorldInfo as loadWorldInfoData`。前者返回完整`entries`对象（原缓存命中读clone；首次响应保原JSON对象）、non2xx为null、fetch/JSON原错误抛出。runtime内部依赖名保持，不新增不存在的stock函数，不改原cache或保存行为。

正式接合检查：`tests/multi-runtime/native-editing/operations/st-worldbook-binding-formal.test.mjs`通过原实际owner/service/browser/account及原world-info handler完成一次绑定；存储、DOM、认证文档边界隔离，0服务/模型/Page。历史5+2+queued独审有效证据在C授权artifact `department-handoffs/compatibility/worldbook-binding/`；推广不重跑这些成熟场。
