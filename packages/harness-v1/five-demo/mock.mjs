/**
 * five-demo 的模型替身只负责 front / judge / crew。
 * curator 与 historian 由正式 program 执行口运行；误路由到这里会明确失败。
 * 判定只使用本次明确交接的当前材料与已记录引用，不读取 seed 或宿主账本。
 */
import { randomUUID } from 'node:crypto';

export function createBehavior() {
  return function behavior(packet) {
    const payload = readPayload(packet);
    switch (packet.agentId) {
      case 'front':
        return { text: JSON.stringify(front(payload)) };
      case 'judge':
        return { text: JSON.stringify(judge(payload)) };
      case 'crew':
        return perform(payload);
      default:
        throw new Error(`five-demo mock: model backend 不执行岗位 "${packet.agentId}"`);
    }
  };
}

function front({ input }) {
  const statement = dePersonalize(String(input ?? ''));
  return {
    kind: 'intent', actor: 'player', act: statement, goal: statement, statement, unresolved: []
  };
}

function dePersonalize(input) {
  const stripped = input.replace(/[我你]/g, '').replace(/[，,。！？!?]/g, '').trim();
  return stripped === '' ? '待定' : stripped;
}

function judge({ intent, materials }) {
  const clock = asObject(materials.clock).elapsedMinutes ?? 0;
  const places = Array.isArray(materials.visiblePlaces) ? materials.visiblePlaces : [];
  const actors = Array.isArray(materials.visibleActors) ? materials.visibleActors : [];
  const recordedPlaces = Array.isArray(materials.recordedPlaces) ? materials.recordedPlaces : [];
  const recordedActors = Array.isArray(materials.recordedActors) ? materials.recordedActors : [];
  const statement = String(intent?.statement ?? '');
  const goingUp = /上楼|上去|上到/.test(statement);
  const goingDown = /下楼|下去|回到入口|返回入口/.test(statement);
  const cafe = places.find((place) => place.kind === 'cafe') ?? null;
  const staff = actors.find((actor) => actor.role === '店员') ?? null;
  const knownCafe = recordedPlaces.find((place) => place.kind === 'cafe') ?? null;

  if (goingDown && cafe !== null) {
    return {
      action: { actor: 'player', statement, ok: true },
      outcome: '沿楼梯下楼，回到高楼入口；咖啡馆和店员仍在原来的地方。',
      elapsedMinutes: clock + 2,
      observation: { visible: ['entrance'], hidden: [cafe.id], boundary: '当前只看见入口；已记录的楼上地点没有消失。' },
      display: { placeName: '高楼入口', staffRole: '' },
      entries: [
        { op: 'set', path: ['actors', 'player', 'location'], value: 'entrance' },
        { op: 'set', path: ['clock', 'elapsedMinutes'], value: clock + 2 }
      ]
    };
  }

  // 曾去过的地点按记录中的 ID 重返，不把离开视野当成实体不存在。
  if (goingUp && cafe === null && knownCafe !== null) {
    const knownStaff = recordedActors.find((actor) => actor.role === '店员' && actor.workplace === knownCafe.id) ?? null;
    return {
      action: { actor: 'player', statement, ok: true },
      outcome: '再次上楼，回到原来的咖啡馆；还是先前的那一个店员。',
      elapsedMinutes: clock + 2,
      observation: {
        visible: [knownCafe.id, ...(knownStaff === null ? [] : [knownStaff.id])],
        hidden: ['后厨'], boundary: '重返已记录的柜台一侧；后厨仍不可见。'
      },
      display: { placeName: knownCafe.name ?? '咖啡馆', staffRole: knownStaff?.role ?? '店员' },
      entries: [
        { op: 'set', path: ['actors', 'player', 'location'], value: knownCafe.id },
        { op: 'set', path: ['clock', 'elapsedMinutes'], value: clock + 2 }
      ]
    };
  }

  // 当前材料和既有记录都没有该地点时，才在此回合生成新实体。
  if (goingUp && cafe === null) {
    const cafeId = `cafe-${randomUUID().slice(0, 8)}`;
    const staffId = `staff-${randomUUID().slice(0, 8)}`;
    return {
      action: { actor: 'player', statement, ok: true },
      outcome: '门推开，上了三楼。那里有一间咖啡馆，里面有一个新来的店员。',
      elapsedMinutes: clock + 2,
      observation: {
        visible: ['entrance', cafeId, staffId], hidden: ['四楼'],
        boundary: '只看见咖啡馆门口与柜台一侧；后厨看不见。'
      },
      display: { placeName: '三楼咖啡馆', staffRole: '新来的店员' },
      entries: [
        // fold 保持完整路径精确语义：父对象的替换必须显式 unset/set。
        { op: 'unset', path: ['places', 'entrance', 'door'] },
        { op: 'set', path: ['places', 'entrance', 'door'], value: { state: 'open', locked: false } },
        { op: 'set', path: ['places', cafeId, 'name'], value: '三楼咖啡馆' },
        { op: 'set', path: ['places', cafeId, 'kind'], value: 'cafe' },
        { op: 'set', path: ['places', cafeId, 'floor'], value: 3 },
        { op: 'set', path: ['actors', staffId, 'role'], value: '店员' },
        { op: 'set', path: ['actors', staffId, 'location'], value: cafeId },
        { op: 'set', path: ['actors', staffId, 'workplace'], value: cafeId },
        { op: 'set', path: ['actors', 'player', 'location'], value: cafeId },
        { op: 'set', path: ['clock', 'elapsedMinutes'], value: clock + 2 }
      ]
    };
  }

  if (cafe !== null) {
    const staffId = staff === null ? null : staff.id;
    return {
      action: { actor: 'player', statement, ok: true },
      outcome: '人已经在咖啡馆里了；那一个店员在柜台后面忙。',
      elapsedMinutes: clock + 1,
      observation: {
        visible: [cafe.id, ...(staffId === null ? [] : [staffId])], hidden: ['后厨'],
        boundary: '看得见柜台这一侧，看不见后厨。'
      },
      display: { placeName: cafe.name ?? '咖啡馆', staffRole: staff?.role ?? '店员' },
      entries: [{ op: 'set', path: ['clock', 'elapsedMinutes'], value: clock + 1 }]
    };
  }

  return {
    action: { actor: 'player', statement, ok: false },
    outcome: '门还关着，过不去。',
    elapsedMinutes: clock,
    observation: { visible: ['entrance'], hidden: ['楼上'], boundary: '门关着，看不见门后。' },
    display: { placeName: '入口', staffRole: '' }, entries: []
  };
}

function perform({ judgment }) {
  const display = asObject(judgment?.display);
  const place = typeof display.placeName === 'string' ? display.placeName : '门那边';
  const staff = typeof display.staffRole === 'string' ? display.staffRole : '';
  const outcome = String(judgment?.outcome ?? '');
  const who = staff === '' ? '一个人' : staff;
  return {
    text: `${place}的门半开着，${who}正把杯子一只只摆上架子，` +
      `杯子碰在一起，声音很轻——${outcome}`
  };
}

function readPayload(packet) {
  const message = (packet.messages ?? []).find((candidate) => candidate.role === 'user');
  if (message === undefined) throw new Error('five-demo mock: 没有 user 消息');
  try {
    const parsed = JSON.parse(message.content);
    return parsed !== null && typeof parsed === 'object' ? parsed : {};
  } catch (cause) {
    throw new Error('five-demo mock: user 消息不是 JSON', { cause });
  }
}

function asObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
