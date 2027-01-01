# 原RPH factory把私有store owner交给可信host

`supplyRphNativeEditingProviderSource({source,ownerImport})`只在构建期对当前原adapter factory供三个准确接点：可选配置`nativeEditing`、同store创建owner、返回Node-only `adapter.nativeEditing`。省略配置不返回新能力，不改旧gateway方法表／页面配置或旧caller条件。正常发行装配给准确模块相对import，生成源随后作为固定执行源码，不在服务启动修改源码。

可信输入为`nativeEditing:{instanceId,assertAuthorized}`，assertAuthorized只接真实Node scope权限，原owner在读前／后与同NativeStore.transact内复核。`adapter.nativeEditing`是`{contract:'native-editing-owner@1',readNative,commitNative}`，不是UI service；①entry把它交`createNativeEditingHostService({owners:{rph:adapter.nativeEditing},...})`，主receiver输出固定DTO。不会把store、完整native、key、dataRoot或函数写入公开bootstrap。

当前正常adapter的store为factory私有，不能在entry另开同dataRoot或另建CAS表。此供件提供合法同store桥接，实际权限来自entry当前实例／登录用户／work，不以测试assertTrue视为真实grant。Host request级授权必须在每笔操作与owner事务提交前保持准确关联；不能用共享可变“当前请求”让并发串权限。

host供`assertNativeEditingAuthorization(scope)`作为本笔Node异步上下文见证；可信entry配置可组合：

```js
nativeEditing: {
  instanceId,
  assertAuthorized(scope) {
    assertNativeEditingAuthorization(scope);
    return originalNativePermission(scope) === true;
  },
}
```

该函数只由host service接受的每笔request上下文调用，原NativeStore事务排队后仍同步复核；不把函数、request或票据传HTTP。没有本笔见证即拒，直接原生旧编辑不消费此新增owner，不受这个新usage前提影响。ST跨进程不可继承此ALS，必须沿同child真实认证transport另核。

源的错误清退调用原closeStores：如果可选owner构建配置无效，释放本次初始化锁后抛原Error，不留下已打开库。后续service退休要先排空已接受编辑，再原adapter释放store；不把receiver卸载签保存成功。
