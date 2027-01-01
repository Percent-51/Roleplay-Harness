import { parsePanelSlash } from '../../compatibility/st-compat/panel-slash-commands.mjs';

/** The trusted shell owns the prompt; author frames cannot decide or persist grants. */
export async function authorizePanelSlash({ play, command, binding, confirm }) {
  if (play.cardSourceFamily === 'legacy-workshop') return { writes: false, pending: true };
  const plan = parsePanelSlash(command);
  if (!plan.writes) return { writes: false, allowed: true };
  if (!binding?.service?.read || !binding.service.decide) return { writes: true, allowed: false };
  const card = play.cardUiIdentity;
  const current = await binding.service.read({ card });
  if (!['workspaceId', 'runtimeId', 'workId', 'cardRevision'].every(key => current.card?.[key] === card[key]))
    throw Object.assign(new Error('授权回执不属于当前卡片版本'), { code: 'CUSTOM_UI_CAPABILITY_STALE' });
  if (Object.hasOwn(current.decisions ?? {}, 'auto_send_message')) return { writes: true, allowed: current.grants.auto_send_message === true };
  const allow = await confirm('允许这张卡的按钮直接执行消息、变量与生成命令吗？\n选择“确定”允许；选择“取消”只填输入框。可在本卡脚本设置中修改。');
  await binding.service.decide({ card, capability: 'auto_send_message', allow });
  return { writes: true, allowed: allow };
}
