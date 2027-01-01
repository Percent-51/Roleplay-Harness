# MagVarUpdate
这是基于 [酒馆助手](https://github.com/N0VI028/JS-Slash-Runner) 的一个脚本，用于提供简单的基于变量的状态维护，并使得状态栏编写不再耗费过多的模型注意力。

## 文档
RPH 打包说明：本地仅保留固定版本的构建输入。可查阅[来源与修改说明](UPSTREAM.md)和[变量更新方法](src/panel/update_method.zh-CN.md)。上游完整教程 `doc/tutorial.md` 和样例目录未随包提供。

上游 `example` 与 `example_src` 目录包含样例角色卡 [圣女理理](https://discord.com/channels/1291925535324110879/1367723727827111998) 的世界书条目和脚本代码。

对于 beta 分支的示例卡，可以参考[此仓库](https://gitgud.io/KazePsi/file-storage/-/tree/master/mobius/example)中的内容，或者直接来[这里](https://discord.com/channels/1134557553011998840/1380780338539663360)。

## 构建

0. 请保证环境上已经正确安装好了 Node.js
1. 使用 `git clone` 克隆本项目
2. `corepack enable & corepack prepare yarn@3.4.1 --activate` 配置 yarn。
3. `yarn install` 进行构建，完成后产物将存放在 `artifact` 目录下。


# 免责声明
- **我们使用了MIT许可证。** 请前往[`LICENSE`](./LICENSE)了解相关许可。

# 贡献者
## 本仓库
<a href="https://github.com/MagicalAstrogy/MagVarUpdate/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=MagicalAstrogy/MagVarUpdate" />
</a>
