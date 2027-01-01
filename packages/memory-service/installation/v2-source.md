# 0.2记忆引擎按最终target整件供应，不改0.1入口

`supplyMemoryArchiveSource()` 返回 24 件完整源码。使用现行档案入口，随附 `storage-port/sqlite-file.mjs`，不重复打入旧版独立入口 `v2/index.mjs`。包含 `index.mjs` 导出的 `v2/people-roster.mjs` 和 `v2/archive.mjs` 引用的 `v2/archive-ranker.mjs`。供源不开启宿主功能、不写个人库；消费方显式传入 `dataRoot` 才构造个人记忆服务。接口与离线验收见 [统一记忆说明](../UNIFIED-MEMORY.md)。

`supplyMemoryV2Source()`返回14件完整源码与唯一入口`product/packages/memory-service/v2/index.mjs`，包括`estimator.mjs`及同请求角色检索的`speech-act-keys.mjs`。供应是return-only，不修改主entry、installer、用户库或当前安装版；不执行引擎、建立连接或注册hook。宿主须显式接入[原生调用端口](../v2/native-port.mjs)，界面通过[公开控制接口](../v2/public-controller.mjs)读写设置；不能因存在回调就自动启用。

合装owner把`moduleSources`按准确path追加到实际下一代INPUT，不整份覆盖现有输入。所有依赖为同目录相对literal或Node builtin，无新外部包、计算加载器、资源与scope登记；用原`validateProductModuleClosure`验证最终输入。旧v1与已准0.1图保留，v2没有改写旧数据库键。

同workspace各控制实例共用原宿主协调器，最终锁顺序为workspace→native，模型Promise外等。宿主供应真实五维scope、完整当前来源与同步proof及两级持久CAS；预算明确选accurate计数或estimated具名版本／model／serializer，后者2048估计＋8192正文UTF8硬限＋累计250ms，不冒准确token。三端按实际原消息格式在预算前构造，cooperative保末条岗位JSON，DSH保block/source/tool/replay。来源按实际岗位和当前cycle/head授权；cooperative首版仅narrate/player-facing，不把玩家可见事实送成actor知识。

来源/clear修订为原真实非负receipt.version（含0），未清阈值-1；两级控制自身CAS版本保持原义。不得把每次head或version+1当来源新修订，clear后无关提交不复活原文；prepared另外核head/cycle，重生复用ID按真实cycle-qualified opaque sourceId，provenance保原ID与receipt。估计器身份由constructor七字段私有固定，估计前后及最终复核拒漂移。

OpenDesign只注册认证public-controller的read、开关、屏蔽和clear。prepare／dispatch／recordCompletion和预算更新留在宿主私有接头；SDK缺报保持null。prepare与最终记忆复核累计预算超限时只舍弃packet、完整原request继续，原取消和非deadline错误保原对象。供应器的关态标识证明它本身不启用功能，不代实际安装版默认关闭验收或真实质量改善。
