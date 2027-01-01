import { createYunyangWork } from './import-content.mjs';

// New authored entry from the original C11 setting; no automatic player choice or reveal.
export function createC11Entry(content) {
  const opening = '康复中心的器械区正收尾。你在通道边等朋友取药，手里拿着手机。唐栀把弹力带挂回架上，一只泡沫轴滚到你鞋边。她朝通道看了一眼：“麻烦借过一下，等药的人要经过。”清洁车的轮子从地胶上轻轻碾过。';
  const playerOpening = `${opening}\n\n你的手机还停在刚确认的唐栀资料页。面前的脸与屏幕里的照片有令人困惑的相似。你还没有问过她，也不知道这份资料从哪里来。她的目光落回通道，等着你回应。`;
  return createYunyangWork(content, { heroineId: 'C11', opening, playerOpening });
}
