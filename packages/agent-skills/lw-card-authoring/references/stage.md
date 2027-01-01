# 让多文件舞台能编辑，也能随包打开

第一次建工程用 scaffoldWorkshopProject({sourceDir, work})，选尚不存在的目录。已有工程用 openWorkshopProject({sourceDir})。不要把任意旧内联模板直接改个版本号；先核对脚手架能否承接原字段和交互。

- work.json 的 ui.sdkVersion 为 2；ui.templates 中舞台入口用 entryFile 指向 ui/index.html。脚手架还生成 ui/stage.css、ui/stage.mjs、ui/ui-config.json。
- 先 listSources()，用 readSource(name) 读取，保存时调用 saveSource({name,expectedRevision,text})。配置用 readConfig() 和 patchConfig({expectedRevision,patch})。遇 WORKSHOP_FILE_CONFLICT 重新读文件并合并，不覆盖别人的改动。
- 先 compileLwWork，再对编译结果执行 lintLwWork。检查每种开局的字段引用、条件与公开内容，再查舞台实际用到的媒体。

发布前调用 auditPublication({engine:'lw',pack,files,config,catalog})。pack 用待发布作品对象，files 是核验过的相对文件名数组。只有包内确有 ui/ui-config.json 或 media/catalog.json 时，才分别传对应对象。不能用空对象冒充缺失文件。检查 issues 的 severity、code、targetPath 和 message；missing-inventory 补清单，missing-file 补文件或纠正引用，asset-reference 核对媒体 ID 与类型。

publishable 为 false 时先修阻断项。通过后用 exportWorkshopProject({sourceDir,output,cover}) 导出，再检查入口、交互、缺图表现和冷开。发布审计不代替实际游玩。
