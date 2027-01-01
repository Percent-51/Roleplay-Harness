# 在最终安装布局中供应可选DSH记忆

使用`dsh-native-source-supplier.mjs`把已准31件memory源码与原native库存交给现有构建器。它只返回构建输入；不选择历史模式，不开启记忆、不改原plugin或native源。

## 沿原构建器消费完整前像

```js
const memorySupply = await supplyDshMemoryNativeSource({
  typescript,
  nativeInventory,       // 原资源组：destination/sourceRoot/files
  memoryModuleSources,   // 已准31件：{ path, source }，包括原plugin全文
  admittedPluginSource,  // 主控冻结的完整原plugin前像
});

const assembled = await buildProductSource({
  ...originalInputs,
  roots: [...originalInputs.roots, ...memorySupply.roots],
  moduleSources: [...originalInputs.moduleSources, ...memorySupply.moduleSources],
  resources: [...originalInputs.resources, ...memorySupply.resources],
  replacementSources: [...originalInputs.replacementSources, ...memorySupply.replacementSources],
  externalPackages: [...new Set([...originalInputs.externalPackages, ...memorySupply.externalPackages])],
});
```

普通入口是否选择这份供应仍由原composition决定。若用`assembleInstalledProductSource`，把源码／资源传入现有`additionalModuleSources`／`additionalResources`、replacement传入`replacementSources`，并追加三包到原`externalPackages`，不覆盖原六包列表；同时保持完整原native资源组。原assembler的inventory external targets跳过遍历，直接builder的95源图不能当作assembler实际消费回证。

只有最终`product`布局使用生成plugin。`nativeInventory.destination`必须为`product/runtime/dsh-tavern/source`，实际安装的原`config.sourceRoot`指同组3.3.0源根。开发／旧factory继续使用原plugin，不拿固定安装投影搭配另一sourceRoot。

## 返回的源码保持原关闭行为

生成plugin仅将第13／14行两计算型import改为相对literal dynamic import，仍在`enabled`和原manifest验证之后懒加载。完整前像由supplier及原builder的replacement门核对，漂移明确拒绝。原storageFactory、事件、lineage、恢复、关闭与错误条件保持。

当前准确供应是31件memory＋64件原native、109条native相对边，以及原manifest资源；生成plugin4,065 B，原4,085 B正文不改。三包保原入口及版本：`marked@16.3.0` ESM、`jsdom@26.1.0` CommonJS、`chevrotain@11.2.0` ESM。supplier提供实际bare使用、manifest、准确入口和许可文件库存证据，不以裸包名代供源。

保留`sourceInventory`指向的**整个原冻结组**，包括node_modules传递依赖及LICENSE／NOTICE。95是本次直接源码图，不是第三方闭包或整包文件数；三包许可不概括原native／宏源码的AGPLv3许可。供应器不安装包、不复制原源或执行native模块。

## 本次核验范围

当前R1先Mock3/3通过，核两前像、原版本／库存／计算依赖拒门、三包manifest全文与name/version、原Error及生成plugin实际VM关闭零访问。随后正式supplier→原builder消费95模块、plugin与三manifest完整相等、零诊断与执行登记。首版返回的包manifest曾错指根manifest，R1已修，首版证据保为历史。实际原composition、安装与history-on另由其责任者消费；0.1保持记忆默认关闭。
