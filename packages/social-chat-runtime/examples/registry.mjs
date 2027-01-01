import { CAMPUS_MYSTERY_PACK } from './campus-mystery-pack.mjs';
import { OFFICE_GOSSIP_PACK } from './office-gossip-pack.mjs';
import { MIDNIGHT_RADIO_PACK } from './midnight-radio-pack.mjs';
import { LOVE_TRIANGLE_PACK } from './love-triangle-pack.mjs';
import { QQ_WATER_GROUP_PACK, QQ_WATER_GROUP_METADATA } from './qq-water-group-pack.mjs';

export { CAMPUS_MYSTERY_PACK, OFFICE_GOSSIP_PACK, MIDNIGHT_RADIO_PACK, LOVE_TRIANGLE_PACK,
  QQ_WATER_GROUP_PACK, QQ_WATER_GROUP_METADATA };
export const examples = Object.freeze({ CAMPUS_MYSTERY_PACK, OFFICE_GOSSIP_PACK, MIDNIGHT_RADIO_PACK,
  LOVE_TRIANGLE_PACK, QQ_WATER_GROUP_PACK });

export const WORK_CATALOG = Object.freeze([
  { id: 'campus-mystery', title: CAMPUS_MYSTERY_PACK.title, runtimeId: 'social-chat-runtime', file: 'examples/campus-mystery-pack.mjs', exportName: 'CAMPUS_MYSTERY_PACK', oneLineHook: CAMPUS_MYSTERY_PACK.tagline, status: 'available' },
  { id: 'office-gossip', title: OFFICE_GOSSIP_PACK.title, runtimeId: 'social-chat-runtime', file: 'examples/office-gossip-pack.mjs', exportName: 'OFFICE_GOSSIP_PACK', oneLineHook: OFFICE_GOSSIP_PACK.tagline, status: 'available' },
  { id: 'midnight-radio', title: MIDNIGHT_RADIO_PACK.title, runtimeId: 'social-chat-runtime', file: 'examples/midnight-radio-pack.mjs', exportName: 'MIDNIGHT_RADIO_PACK', oneLineHook: MIDNIGHT_RADIO_PACK.tagline, status: 'available' },
  { id: 'love-triangle', title: LOVE_TRIANGLE_PACK.title, runtimeId: 'social-chat-runtime', file: 'examples/love-triangle-pack.mjs', exportName: 'LOVE_TRIANGLE_PACK', oneLineHook: LOVE_TRIANGLE_PACK.tagline, status: 'available' },
  { ...QQ_WATER_GROUP_METADATA, runtimeId: 'social-chat-runtime', file: 'examples/qq-water-group-pack.mjs', exportName: 'QQ_WATER_GROUP_PACK', status: 'available' },
  { id: 'wechat-three-realms', title: '微信通三界', runtimeId: 'social-chat-runtime', file: 'examples/wechat-three-realms-pack.mjs', exportName: 'WECHAT_THREE_REALMS_PACK', oneLineHook: '一部旧手机，三个群；楼下的熟人，可能只是你认识的其中一面。', status: 'available' },
].map(row => Object.freeze(row)));

/** 作品库只读元数据；不加载占位包、不驱动调度。 */
export function listWorks() { return WORK_CATALOG.map(row => structuredClone(row)); }
