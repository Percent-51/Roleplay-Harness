import { createWorkPrograms } from '../../work-programs.mjs';
import { createAdoptedWorkPrograms } from '../../adopted-work-programs.mjs';
import { createCooperativeWorkPrograms } from '../../cooperative-work-programs.mjs';
import { copy, fail } from '../../protocol.mjs';

/** 请求登记、本人限制与原话出处；不复制世界账或资料访问权。 */
export function createAfterClosingPrograms({ workId, actorId, playerId }) {
  const choices = state => [
    ...(!state.pause ? [{ id: 'dossier.request', title: '申请核查相关原件', kind: 'program' }] : []),
    { id: 'public-question', title: '询问公开目录', kind: 'narrative', input: '我只问公开目录上的编号差异。' },
    { id: 'compare-register', title: '比对公开交接登记', kind: 'narrative', input: '我改查公开交接登记的日期，不再申请封存原件。' },
  ];
  const programs = createWorkPrograms({ id: `${workId}.requests`, version: '1',
    actions: [{ id: 'dossier.request', title: '申请核查相关原件',
      description: '在当面接待台登记一条1至80字的书面原件申请，保管员可见；登记不是批准或实际查阅。本人已发表的当日限制生效后，不再登记这份原件的申请。',
      inputSchema: { type: 'object', properties: { line: { type: 'string' } },
        required: ['line'], additionalProperties: false } }],
    views: [{ id: 'panel' }, { id: 'channel' }],
    implementations: {
      actions: { 'dossier.request'(state, { line }) {
        if (!line.trim() || line.length > 80) return { status: 'rejected', code: 'REQUEST_LINE_INVALID',
          result: { delivered: false, reason: '申请须为1至80字的短话。' } };
        if (state.pause) return { status: 'rejected', code: 'DOSSIER_REQUEST_PAUSED',
          result: { delivered: false, reason: '这份原件的当日申请已暂停，仍可核查公开资料。' } };
        return { status: 'candidate', state: { ...state,
          transmissions: [...state.transmissions, { line }] }, result: { delivered: true, line } };
      } },
      views: {
        panel: state => ({ transmissions: copy(state.transmissions), pause: copy(state.pause),
          availableChoices: choices(state) }),
        channel: state => ({ paused: !!state.pause }),
      },
    },
  });
  const adoptedPrograms = createAdoptedWorkPrograms({ id: `${workId}.spoken-boundary`, version: '1',
    updates: [{ id: 'dossier.pause', sourceKinds: ['told'],
      description: '只在本人真正向玩家说出这份原件今天不要再申请的限制时提出，逐字引用已发表原话。拒绝一次不自动暂停；不打开原件，不撤销已登记请求，不解除封存。',
      inputSchema: { type: 'object', properties: { quote: { type: 'string' } },
        required: ['quote'], additionalProperties: false } }],
    actors: { [actorId]: ['dossier.pause'] },
    implementations: { 'dossier.pause'(state, { quote }, evidence) {
      const originals = evidence.records.filter(row => row.kind === 'told' && row.speakerId === actorId &&
        row.knownBy.includes(playerId) && row.text === quote);
      if (evidence.actorId !== actorId || !quote.trim() || !originals.length)
        fail('DOSSIER_PAUSE_SOURCE_INVALID', '限制只能引用保管员实际向玩家发表的逐字原话。');
      if (state.pause) return { status: 'rejected', code: 'DOSSIER_ALREADY_PAUSED',
        result: { paused: true, reason: '原限制仍有效，不重新签发。' } };
      return { status: 'candidate', state: { ...state, pause: { quote,
        sourceIds: originals.map(row => row.id), requestId: evidence.requestId } },
        result: { paused: true, sourceIds: originals.map(row => row.id) } };
    } },
  });
  return createCooperativeWorkPrograms({ programs, adoptedPrograms,
    initialState: { transmissions: [], pause: null },
    surfaces: [{ id: 'archive-panel', actions: ['dossier.request'], views: ['panel'] }],
    roleViews: { host: ['channel'], narrate: ['channel'], actors: { [actorId]: ['channel'] } },
    projectReceipt(receipt) {
      return [{ text: receipt.status === 'candidate'
        ? `书面申请「${receipt.result.line}」已登记在当面接待台，保管员可见；尚未批准或查阅原件。`
        : `没有重新登记原件申请：${receipt.result.reason}`,
        entityIds: receipt.status === 'candidate' ? [playerId, actorId] : [playerId],
        knownBy: receipt.status === 'candidate' ? [playerId, actorId] : [playerId], readerVisible: true }];
    },
  });
}
