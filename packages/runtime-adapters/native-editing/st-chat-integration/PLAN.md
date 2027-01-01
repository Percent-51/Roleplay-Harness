# ST 同 child 原生成与保存接线

本域把已冻 `st-trusted-chat-source@1` 接到原 ST 1.19.0 服务，生成固定执行源，而非启动时修改源码。原未供 usage 的 HTTP、十四处 provider fetch、账号队列及 atomic writer 保持原语义。

## 可信链

1. parent 从自己的 prepared owner 读取 scope、document、request/run 及原聊天定位；不从 HTTP header/body 授权。
2. parent 经私有 IPC 登记不复用的 preflight socket，在原 `/api/ping` 的认证 middleware 后用真实 `request.user` 取得短 native lease；HTTP 回复不带 lease。
3. 专用 generate socket 的完整字节与四元组经 IPC 登记并 ACK 后才能发送。child 在原认证之后、prompt 后处理之前核 raw bytes、账号与身份，绑定原 proof port。
4. 原十四处 fetch 的末核仍由原 proof port 完成并立即放 native fence；新增观察只消费 provider Response 的 clone。
5. 仅有显式固定 trusted formatter owner 时，atomic 保存后的原 callback 才核完整 records、唯一 row/swipe，再供原 completion owner。没有它仍可原 play，completion=false。

## 生命周期与验证

新操作先登记再异步；关闭关新并排完本批全部 settled，保原错误，不自动重发或第二 save。IPC/账号失败不能回落未认证 completion。测试隔离 socket/process/FS，无 listen、服务、模型、Page；Node heap208MiB/stack8192。交付完整 target/body、发行 files、AGPL 许可、原 caller 差额与能力边界给父整合。
