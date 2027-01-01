api.messages.postprocess(message => ({ ...message, text: `【插件显示】${message.text}` }));
api.variables.provide(namespace => ({ count: (api.variables.read(namespace).count ?? 0) + 1 }));
api.generation.before(({ fragments, variables }) => ({
  fragments: [...fragments.filter(fragment => fragment.id !== 'style'),
    { id: 'style', role: 'system', text: `保持自然对话。计数：${variables['flow-demo'].count}` }],
}));
api.events.on('message.arrived', event => api.log('info', `消息：${event.message.text}`));
api.events.on('settlement.after', event => api.log('info', `结算：${event.revision}`));
api.events.on('save.after', event => api.log('info', `保存：${event.reason}`));
