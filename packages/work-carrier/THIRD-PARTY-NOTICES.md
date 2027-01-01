# 第三方依赖与许可（本候选固定版本）

本候选在自身目录内通过公共 npm 安装固定版本，`--ignore-scripts`（未执行任何 lifecycle script），不安装全局。**真实事故**：首次安装因候选尚无 package.json 被 npm 向上写入仓库根（见 ROOT-SCOPE-INCIDENT-2018.txt）；随后仅在候选目录本地安装，首次事故后未再修改/删除共享域，main 拥有共享恢复，不声称根字节完全恢复。不随 node_modules 整包交付 main，采用方按 `package.json`/`package-lock.json` 可复现安装。

- parse5@7.1.2 license=MIT
  - LICENSE (1109B)
- entities@4.5.0 license=BSD-2-Clause
  - LICENSE (1260B)
- postcss@8.4.31 license=MIT
  - LICENSE (1095B)
- postcss-value-parser@4.2.0 license=MIT
  - LICENSE (1074B)
- picocolors@1.1.1 license=ISC
  - LICENSE (787B)
- source-map-js@1.2.2 license=BSD-3-Clause
  - LICENSE (1526B)
- nanoid@3.3.20 license=MIT
  - LICENSE (1095B)

## 可复现安装

```
npm install --ignore-scripts --no-audit --no-fund
# 首装固定版本命令（package.json/lock 已锁定精确版本）：
npm install --ignore-scripts --no-audit --no-fund --save-exact parse5@7.1.2 postcss@8.4.31 postcss-value-parser@4.2.0
```
