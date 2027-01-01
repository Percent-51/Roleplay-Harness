import { createWorkPrograms } from '../../../work-programs.mjs';
import { createCooperativeWorkPrograms } from '../../../cooperative-work-programs.mjs';
import { assertRainroomWork } from './work-catalog.mjs';

const frames = [
  { id: 'frame-17', edgeNumber: 17, detail: '栈桥的一角' },
  { id: 'frame-18', edgeNumber: 18, detail: '两人背影' },
  { id: 'frame-20', edgeNumber: 20, detail: '水面' },
  { id: 'frame-21', edgeNumber: 21, detail: '船头' },
];
const ordered = frames.map(row => row.id);
const gapNote = '第19号未见；仅核冲印边缘顺序，不证明拍摄年代、人物身份或影片完整。';
const refused = (code, message) => ({ status: 'rejected', code, result: { message } });

// 纯factory：仅使用准确登记Work和固定规则构造原能力，无Runtime、模型或工具执行。
export function createRainroomPrograms(work) {
  const exact = assertRainroomWork(work), v2 = exact.version === '1.1.0';
  const programs = createWorkPrograms({ id: `${exact.id}.sequence`, version: v2 ? '2' : '1',
    actions: [
      { id: 'sequence.check', title: '核对个人扫描件顺序', interaction: 'program-only',
        description: '仅核个人数字检视页四张扫描件各一次、冲印边缘序号递增。frame-17=17，frame-18=18，frame-20=20，frame-21=21；缺19号须保留。不是原片处理、公开介绍或人物鉴定。',
        inputSchema: { type: 'object', properties: { frameIds: { type: 'array', items: { type: 'string', enum: ordered } } },
          required: ['frameIds'], additionalProperties: false } },
      { id: 'sequence.pin', title: '固定个人检视笔记', interaction: 'program-only',
        description: '只固定已经成功核对的个人序列，不发表、不放映、不替任何人知情或签字。' +
          (v2 ? 'gapAcknowledged=true表示玩家明确保留第19号未见的限定语；false拒绝。' : '未核对时拒绝，重复固定不另建笔记。'),
        inputSchema: v2 ? { type: 'object', properties: { gapAcknowledged: { type: 'boolean' } }, required: ['gapAcknowledged'], additionalProperties: false } :
          { type: 'object', properties: {}, additionalProperties: false } },
    ], views: [{ id: 'inspection' }], implementations: {
      actions: {
        'sequence.check'(state, args) {
          if (state.pinnedNote !== null) return refused('NOTE_FIXED', '个人笔记已经固定，未改动原序列或新建笔记。');
          if (args.frameIds.length !== frames.length) return refused('FRAME_SET_INCOMPLETE', '须选17、18、20、21四张各一次；本次未建立核对结果。');
          if (new Set(args.frameIds).size !== frames.length) return refused('FRAME_REPEATED', '同一张扫描件重复出现；本次未建立核对结果。');
          const conflict = args.frameIds.findIndex((id, index) => id !== ordered[index]);
          if (conflict >= 0) return refused('EDGE_ORDER_CONFLICT', `第${conflict + 1}位不是应有的${frames[conflict].edgeNumber}号；仅凭影像相似不能替代边缘序号。`);
          return { status: 'candidate', state: { ...state, checkedOrder: [...args.frameIds], missingEdgeNumbers: [19] },
            result: { message: '个人检视页核对为17 → 18 → 20 → 21，缺第19号。仅核冲印顺序，未鉴定人物、年代，也未公开或放映。' } };
        },
        'sequence.pin'(state, args) {
          if (state.pinnedNote !== null) return refused('NOTE_ALREADY_PINNED', '这份个人检视笔记已固定，没有增加第二份。');
          if (state.checkedOrder === null) return refused('SEQUENCE_NOT_CHECKED', '尚无成功核对的序列，个人笔记没有固定。');
          if (v2 && !args.gapAcknowledged) return refused('GAP_ACK_REQUIRED', '请明确保留“第19号未见”的限定语；个人笔记没有固定。');
          return { status: 'candidate', state: { ...state, pinnedNote: { frameIds: [...state.checkedOrder], missingEdgeNumbers: [...state.missingEdgeNumbers],
            ...(v2 ? { limitation: gapNote } : {}) } },
            result: { message: '已固定一份个人检视笔记：17 → 18 → 20 → 21，缺第19号。' + (v2 ? gapNote : '') + '本次固定操作没有向顾见潮展示或发表笔记。' } };
        },
      }, views: { inspection: state => ({ frames, ...state }) },
    } });
  return createCooperativeWorkPrograms({ programs,
    initialState: { checkedOrder: null, missingEdgeNumbers: [], pinnedNote: null },
    surfaces: [{ id: 'inspection-panel', actions: ['sequence.check', 'sequence.pin'], views: ['inspection'] }],
    // 私人检视页没有NPC读面或待回应；同室本身不授知。
    projectReceipt: receipt => [{ text: receipt.result.message, entityIds: [exact.play.playerEntityId],
      knownBy: [exact.play.playerEntityId], readerVisible: true }],
  });
}
