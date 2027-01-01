/** 新皮快捷继续：只打开此次选中的原作品和原会话。 */
export async function resumePlayerSession(controller, work, sessionId) {
  const { runtimeId, workId } = work;
  if (!await controller.select(work)) return false;
  const { selected } = controller.getSnapshot();
  if (selected?.runtimeId !== runtimeId || selected.workId !== workId) return false;
  return controller.open('resume', sessionId);
}
