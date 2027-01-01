// 专属父子IPC只转达正常signal；原ST handler拥有清理与退出值。
if (process.platform === 'win32' && typeof process.send === 'function') {
  let accepted = false;
  process.on('message', message => {
    if (message?.type !== 'st-native-normal-stop' || typeof message.requestId !== 'string' || accepted) return;
    if (process.listenerCount('SIGTERM') === 0) {
      process.send({type:'st-native-normal-stop-rejected',requestId:message.requestId,
        code:'ST_NATIVE_STOP_HANDLER_MISSING',message:'Original ST graceful signal handler is not installed'});
      return;
    }
    accepted = true;
    process.emit('SIGTERM');
  });
}
