# 从最小集开始：值班室的三件事

这份骨架只填写[入门指南的八组字段](../../../../docs/living-world-quickstart.md#第一步只写最小集八组)：一个场景、两个人（玩家与许宁）、三件待办事，不加路线、日程、按钮、数值或作品程序。

开局停在值班室交接前。玩家提议先核登记、暂缓另外两件事；许宁自己决定调整当前目标顺序。验收看三件事：开场可读、一回合有正文、提交后的本人 `goals` 确实改变。目标变化表示“决定先做”，不表示登记、整理或钥匙确认已经完成。

- 作者骨架：[work.json](work.json)。
- 逐组勾选与回放摘要：[VERIFICATION.md](VERIFICATION.md)。
- 用 Node.js 24 在源码根目录运行[固定示例测试](tests/minimal.test.mjs)：`node --test packages/cooperative-rp-runtime/works/minimal-start/tests/minimal.test.mjs`。默认只打印摘要。

测试使用原 runtime 的内存实例和确定性 Mock 后端；不接真模型。`validateWork` 自动补入的空默认值不是作者新增声明。
