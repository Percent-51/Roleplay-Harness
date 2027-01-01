// Internal, native-process capabilities. Enumerable symbols survive the
// original request spreads; JSON and another module instance cannot mint them.
const jobKey = Symbol('native-director-job');
const preparationKey = Symbol('native-director-preparation');
const tokens = new WeakSet();
export const nativeDirectorTaskDenied = () => Object.assign(new Error('原导演缺少当前 job 与素材准备的任务证明'), {
  code: 'DSHT_NATIVE_DIRECTOR_TASK_SCOPE',
});
function attach(request, key, assertCurrent) {
  const token = Object.freeze({ assertCurrent });
  tokens.add(token);
  return { ...request, [key]: token };
}
export const attachNativeDirectorJob = (request, assertCurrent) => attach(request, jobKey, assertCurrent);
export const attachNativeDirectorPreparation = (request, assertCurrent) => attach(request, preparationKey, assertCurrent);

export function captureNativeDirectorTask(input) {
  const job = input[jobKey], preparation = input[preparationKey];
  if (!tokens.has(job) || !tokens.has(preparation)) throw nativeDirectorTaskDenied();
  const window = input.window && Object.freeze({ first: input.window.first, through: input.window.through });
  return Object.freeze({
    assertCurrent(chat, context) {
      input.signal.throwIfAborted();
      if (input.task !== 'stage-director' || input.persistent !== false ||
        (window ? context?.window?.first !== window.first || context?.window?.through !== window.through : context?.window)) {
        throw nativeDirectorTaskDenied();
      }
      job.assertCurrent(chat);
      preparation.assertCurrent(chat);
      input.signal.throwIfAborted();
    },
  });
}
