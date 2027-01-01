# 工坊导入与发布检查

导入时，宿主给每份材料分配不含正文的 `sourceId`，调用 `readQuarantinedMaterial({sourceId, kind, text})`（`quarantined-reader.mjs`，`kind` 为 `document`、`card` 或 `web`）。只把返回的冻结视图作为引用数据，用 `textContent` 展示。`findings` 是结构风险计数。不得把视图反解成消息、工具参数或写入草稿的补丁，也不得插入系统指令。纯文本的语义诱导无法靠模式识别穷尽；阅读步骤不授写权，采纳另走作者确认。

发布前，在目标引擎编译、静态目录核验后，从 Node 专用 `authoring.mjs` 调用：

```js
const report = auditPublication({ engine: 'lw', pack, config, catalog, files, secretLiterals });
if (!report.publishable) return report;
```

`engine` 由宿主指定为 `lw` 或 `at`。`pack` 是合并分文件后的原始作品数据；`config`、`catalog` 为对应 JSON，`files` 是宿主核实过的包内普通文件相对路径数组，含这两份文件本身。没有相应文件就省略对象。`secretLiterals` 可补充作者指定的精确哨兵。热区角色键是舞台局部标识，若作品另有角色映射，传 `portraitCharacterIds` 指定允许的局部键。

`issues[]` 含 `issueId / severity / code / targetPath / message`，泄漏只指向来源位置，不回传秘密。`error` 阻断，`warn` 交作者复核。只对公开字段检查显式秘密标记、完整私密文本与作者哨兵，不推断改写后的语义，不比较角色观点。自动匹配的私密正文去空白后至少 4 个 UTF-16 单元，短暗号请显式加入 `secretLiterals`。净室词检查覆盖输入 JSON，其他源文件仍走打包扫描。此入口不运行作品脚本，不替代目标引擎校验、真实目录边界或 `index.mjs` 的回合正文守卫。

## 回合正文：后幕地名逐个核对来源

玩家只问过“桐桥”，不等于主笔能接着透露“砂港”。作品启用 `spoiler` 并在当前节点适用的规则里列出 `sceneVocabulary` 时，守卫逐个核对句中尚未到 `firstAct` 的词。只有规则允许的来源才算：`allowPlayerEcho` 允许复述玩家本轮或此前说过的词，`allowActMaterialTerm` 允许采用本幕材料里的词。助手自己说过不算来源。词能复述，不代表两地的关系已经证实。

旁白、对话和假设问句同样核查地名；命中无来源的词时按原有规则处理该句，保留相邻正常句。单独的事实剧透检查仍豁免假设句。未声明场景词的作品不增加检查；全句删空时仍按原 `allowEmpty` 处理。
