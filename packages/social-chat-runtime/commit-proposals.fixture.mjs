export const NOW = '2026-11-29T12:00:00.000Z';
export function fixturePack() {
  return {
    schemaVersion: 'social-chat-pack/v1', id: 'commit-proposal-fixture', title: '水与钱', worldSummary: '朋友之间的日常。',
    player: { id: 'player', name: '玩家' },
    characters: [{ id: 'friend', name: '朋友', bio: '邻居', persona: '热心', speechStyle: '一句短话',
      habits: { activeHours: '00:00-24:00', dmTendency: 0, recallRate: 0 },
      initialRelationships: { player: { affinity: 10, trust: 8, note: '认识' } } },
    { id: 'other', name: '旁人', bio: '群友', persona: '安静', speechStyle: '简短',
      habits: { activeHours: '00:00-24:00', dmTendency: 0, recallRate: 0, verbosity: 'lurker' } }],
    rooms: [{ id: 'main', kind: 'group', name: '日常', memberIds: ['player', 'friend', 'other'] }],
    initialMessages: [], initialVariables: { water: 4, coins: 10, parcelStatus: '未读', extra: 5 },
    variableDefs: [{ key: 'water', label: '瓶装水', kind: 'number', min: 0 },
      { key: 'coins', label: '钱币', kind: 'number', min: 0 },
      { key: 'parcelStatus', label: '包裹消息', kind: 'string' }, { key: 'extra', label: '未选入的值', kind: 'number' }],
  };
}
export function enableCommitProposals(pack = fixturePack()) {
  pack.commitProposals = {
    variables: [{ key: 'water', category: 'item', description: '玩家持有瓶装水；送出减少' },
      { key: 'coins', category: 'money', description: '玩家的钱币余额；花费减少' },
      { key: 'parcelStatus', category: 'message', description: '包裹消息状态' }],
    relationships: [{ characterId: 'friend', targetId: 'player', metrics: ['trust', 'affinity'] }],
    messageStatus: ['recalled'],
  };
  return pack;
}
export const sessionOptions = { sessionId: 'commit-test', workspaceId: 'commit-test', branchId: 'main', now: NOW, virtualTime: NOW };
export const options = { maxAutonomousHops: 0, rng: () => .1 };
export const naturalReply = { bubbles: ['听到了'], variableProposal: { extra: 6 },
  relationshipDelta: { targetId: 'player', trustDelta: 1, reason: '听你说完' } };
