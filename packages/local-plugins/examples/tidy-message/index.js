api.messages.postprocess(message => ({ ...message, text: message.text.trimEnd() }));
api.log('info', '消息处理器已注册');
