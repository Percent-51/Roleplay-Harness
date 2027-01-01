// 《末日边缘》锚点选择表。仅在开档时与原作合并；宿舍归来是推演分支，不改原作默认开场。
const hall = 'campus_auditorium', dorm = 'player_campus_dormitory';
const common = {
  locationIds: [hall, dorm],
  ruleIds: ['RULE_CORE_AUTONOMY', 'RULE_PLAYER_SOVEREIGNTY_AND_FAIL_FORWARD', 'RULE_COGNITIVE_FIREWALL_NO_META'],
  ledgerKeys: ['body_summary', 'body_injuries', 'carried_items'],
  premise: '燕海大学迎新晚会，校园内的人各有自己的去处。',
  relations: [['npc_旭风', 'npc_黄志强'], ['npc_黄志强', 'npc_赵有才']],
  external: { name: '林越', identity: '来校园看晚会的校友' },
};
const seat = { id: 'npc_黄志强', recognizedBy: ['npc_旭风'], memories: [
  { kind: 'experience', source: 'npc_黄志强.tensions.npc_赵有才', text: '我和赵有才平时互损，遇到外人找茬却一致对外。', at: 0 },
  { kind: 'experience', source: 'auditorium-rebirth-eve', text: '我在大会堂听到报幕员念出曲名《轮回》。', at: 0 },
] };
const positions = { npc_黄志强: hall, npc_柳叶叶: hall, npc_旭风: dorm, npc_赵有才: dorm };
export const apocalypseAnchors = {
  workId: 'apocalypse-edge-v3', version: '4.0.0', anchors: [
    { ...common, id: 'concert', historyId: 'original', time: 0, openingMinuteOfDay: 19 * 60, label: '迎新夜 · 报幕',
      openingId: 'auditorium-rebirth-eve', positions, entryIds: ['opening_stage', 'npc_旭风-home'], seats: [seat],
      summary: '燕海大学大会堂的排灯熄灭，报幕声未落，柳叶叶在古筝后坐定，指尖停在琴弦上。' },
    { ...common, id: 'return', historyId: 'inferred-return', time: 30, openingMinuteOfDay: 19 * 60 + 30, label: '推演 · 半小时后回到四号寝室',
      openingId: 'dorm-quiet-dusk', positions: { ...positions, npc_黄志强: dorm }, present: ['npc_旭风', 'npc_赵有才', 'npc_黄志强'],
      entryIds: ['npc_旭风-home', 'concert-repertoire'],
      seats: [{ ...seat, recognizedBy: [...seat.recognizedBy, 'npc_赵有才'] }],
      summary: '周日十九点三十分，四号寝室窗外还听得见大会堂的鼓点。旭风刚放下哑铃，赵有才往桌角丢了一袋红肠。' },
  ],
};
