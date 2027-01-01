api.variables.provide(() => {
  const current = api.variables.read();
  return { scene: current.scene ?? '未命名场景', provider: 'scene-variables' };
});
api.log('info', '变量提供者已注册');
