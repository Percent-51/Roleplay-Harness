# SillyTavern 适配器许可与来源

本模块按 AGPL-3.0 提供，完整文本见相邻 LICENSE。官方 SillyTavern 1.19.0 由 SillyTavern 贡献者维护，来源 https://github.com/SillyTavern/SillyTavern 。

0.2 的 Windows 与 Android 客户端使用固定执行层。实际选取的文件、修改和许可见产品根下 `resources/text-runtime-fixed/sillytavern/public-agpl-v1/manifest.json` 和同目录的 `licenses/`。该目录不是完整上游发行物；公开提供产品时须另附同一版本的对应源码、构建材料与第三方声明。

独立原生版另有进程管理、代理及调用原生导出 API 的桥，不修改官方源文件。独立版通过受控原生服务 `/__managed/bridge.js` 提供桥源码，随该版本在 `vendor/SillyTavern-1.19.0` 保留原发行物、源码和依赖声明，连同本模块源及运行方式一起交付。

本声明只适用于此适配器与实际采用的 ST 组件，不改变其他平台、客户端或作品素材各自的许可。测试原创卡沿其 CC0-1.0 声明使用；不纳入未知角色卡或第三方扩展。
