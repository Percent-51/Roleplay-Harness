# MVU 固定源码与本地修件

上游：`https://github.com/MagicalAstrogy/MagVarUpdate`。

固定源 commit：`d03b7dc8a6ebf9bd611c7e2dc91f3b35462deebc`。本目录只收该 commit 的必要构建源、原 package/lock/config 和 `LICENSE`，不复制其它运行时的 MVU 源。许可按原 `LICENSE` 保留。

`src/function/update/index.ts::initResponse` 的自动消息 caller 直接按原 row 对象、swipe、`gen_started` 与正文去重，不再用全局 3 秒 throttle。原请求即时启动；变量提交按到达顺序串行；非阻塞模式的 receive 返回 setup，原 render Promise 等待实际写回。手工 force、原错误与卸载取消链保留。

构建：原 `packageManager=yarn@3.4.1`，执行 `yarn install --immutable`、`yarn build`。构建只输出 `artifact/`，不 watch、不监听 socket。`__COMMIT_ID__` 为 `d03b7dc8+canonical-response-r1`，不读取父仓库 HEAD 冒充 MVU commit。

原 beta URL 只在明确批准的 managed Helper 集成中按本 pin 锁定；产物的静态供应路径为 `/__managed/unified-execution/vendor/mvu/bundle.js`。原卡保存的 beta import 保留。
