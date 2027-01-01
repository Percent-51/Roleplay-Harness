// 仅用于既有 stageRph02Candidate 的精确字节审计门；不得按路径通配放行。
export const ANDROID_FULL_DYNAMIC_IMPORT_AUDIT = Object.freeze([
  {
    path: 'harness-v1/code-snapshot.mjs',
    expression: 'import(pathToFileURL(path.join(root, file)).href)',
    sha256: 'a2534c5849f7df9a6217fb0f1d9a1a466250bb09a8c1c1b6282c6430c98bffeb',
    reason: 'Living-World 受审作品代码实例域：file 经过 normalise，来自 verifiedCode 声明；registerHooks 以 activeScopes、checkModule 和 pathInScope 拒绝快照之外的模块与未声明 builtin。运行副本仅由已核字节创建，不读取原作品活目录。',
  },
  {
    path: 'packages/desktop-product/installed-native-profile.mjs',
    expression: 'import(url)',
    sha256: '7bb6b69573c32cfb7414dc05053ee9f6f60eb92513ace60f0b7a7dd14d3e5058',
    reason: '保留外部原生桌面供件检查函数；安卓入口未提供 runtimeRoots/native ports/normalLifecycle/tavernProductRoot，不创建或调用 installed native profile。ST/AT/LW 使用同进程 runtime owner，不把此函数作为安卓依赖加载入口。',
  },
  {
    path: 'packages/runtime-adapters/dsh-tavern/creator-owner-plugin.candidate.mjs',
    expression: "import(pathToFileURL(join(config.sourceRoot, 'tavern-plugin/lib/domain/card-openings.js')).href)",
    sha256: '89b96e2155477024b2dce0d5bb791bcae7f534ad679d3599f2ca2657379c27ab',
    reason: '完整候选保留原外部 DSH 创作 owner 插件，安卓入口没有提供外部 DSH runtime/sourceRoot，也不在 Context 安装这个插件；安卓工坊使用 trusted bootstrap 创建的本地 workshop owner。此动态加载仅属于另行提供的外部 native owner。',
  },
  {
    path: 'packages/runtime-adapters/dsh-tavern/creator-owner-registry.candidate.mjs',
    expression: "import(pathToFileURL(load.resolve('@deepseek-ai/dsh-llm')).href)",
    sha256: 'f74636e98dd18a75373ecfc71f756bd7c810d55ffbc0a02a815c59ed0d9fd543',
    reason: '外部 native 创作预约在原 registry 中解析 config.runtimeRoot 的精确 dsh-llm 包；安卓不连接这个外部 creator owner，AT 本地 dsh adapter 的静态依赖由候选精确锁供应。该外部加载不参与安卓标准 ST/AT/LW 启动链。',
  },
  {
    path: 'packages/runtime-adapters/dsh-tavern/creator-owner-registry.candidate.mjs',
    expression: "import(pathToFileURL(load.resolve('@deepseek-ai/dsh-tools')).href)",
    sha256: 'f74636e98dd18a75373ecfc71f756bd7c810d55ffbc0a02a815c59ed0d9fd543',
    reason: '同一外部 native 创作预约的 opening tool 分支，只有 useOpeningTool 启用后才加载；安卓不连接外部 creator owner，本地 AT dsh-tools 由静态精确锁供应。',
  },
]);
