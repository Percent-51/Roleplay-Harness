# 第三方依赖与许可

本模块动态 import 现有安装的公开导出，不复制 DSH 模型引擎或 helper。没有安装、升级、修改依赖，没有 node_modules junction。固定入口及原字节 SHA-256 见同目录 `dependencies.json`；实际解析路径与运行载入记录在本轮 evidence-D 中。

| 包 | 固定版本 | 实际用途 | 许可 |
|---|---|---|---|
| `@deepseek-ai/dsh-llm` | `0.2.1-rc.3` | `BlockAssembler` 流组装 | MIT，Copyright (c) 2026 DeepSeek |
| `@deepseek-ai/dsh-llm-deepseek` | `0.2.1-rc.3` | `DeepSeekAdapter` 序列化、fetch、SSE翻译 | MIT，Copyright (c) 2026 DeepSeek |
| `eventsource-parser` | `3.1.1` | usage 字段观测 `createParser`；DSH 内部 `EventSourceParserStream` | MIT，Copyright (c) 2026 Espen Hovlandsdal |

DSH 继续使用本机安装的传递依赖。本轮锁定直接实际使用的公开入口和 parser stream 入口，不声称对全部 node_modules 做供应链审计。所有依赖均无本轮源码修改。

以下许可文本对应本机依赖 LICENSE；原 LICENSE hash 同样记录在 `dependencies.json`。

```text
MIT License

Copyright (c) 2026 DeepSeek
Copyright (c) 2026 Espen Hovlandsdal <espen@hovlandsdal.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
