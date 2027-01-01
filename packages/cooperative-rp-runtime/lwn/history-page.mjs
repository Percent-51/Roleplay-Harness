import { requireLwn } from './work.mjs';

const labels = {
  'heard:speech': '我听见的话',
  'heard:whisper': '对方只说给我听的话',
  'own:whisper': '我只说给对方听的话',
  'observed:action': '我看见的动作',
  'observed:attempt': '我目睹的尝试',
  'observed:performance': '对方的言行',
  'observed:observation': '现场所见',
  'own:action': '我的行动',
  'own:performance': '我的言行',
  'own:afterExit': '我离开后',
  'own:whileAway': '我还没回来时做的事',
  'own:offstage': '我留在原处时',
  'own:selfNote': '我当时留给自己的话',
  'own:nextMove': '我当时想接着做的事',
  'own:afterPartingPlan': '分别后我打算做的事',
  'observed:offstage': '在原处收到的言行',
};
// Theatre hands over an unsegmented excerpt. Unlike a classified action
// in the earlier flows, it can be entirely spoken, including hearsay.
const playerAction = '我感知的言行';
const excerptLabels = new Set([...Object.values(labels), playerAction]);

// compactRow keeps one labelled excerpt beside author and scope metadata.
export function sentExcerpt(item) {
  if (item.kind !== undefined) return item.excerpt;
  for (const key of Object.keys(item)) if (excerptLabels.has(key)) return item[key];
}

// Read a perception in the layout actually sent. Permissions still come
// from the original receipt, never from a field in this presentation.
export function historyExcerpt(item, relation, kind) {
  if (item.kind === undefined) {
    if (relation === 'observed' && kind === 'action' && item.author === 'player' && Object.hasOwn(item, playerAction))
      return item[playerAction];
    return item[labels[relation + ':' + kind]];
  }
  if (item.relation === relation && item.kind === kind) return item.excerpt;
}

function compactRow({ turnNumber, perceptions }, theatre) {
  return { turnNumber, perceptions: perceptions.map(({ author, relation, kind, excerpt, ...scope }) => {
    const label = theatre && author === 'player' && relation === 'observed' && kind === 'action'
      ? playerAction : labels[relation + ':' + kind];
    requireLwn(label, 'LWN_STALE_SOURCE');
    return { author, [label]: excerpt, ...scope };
  }) };
}

function pageStride(saving, total, length) {
  return [16, 8, 4, 2, 1].find(n => (n - 1) * total <= saving * length);
}

// 'rows' is the already verified inbox, newest first. Keep the model's rendering
// separate from the original receipts that will be checked through commit.
export function historyPage({ sent, content, rows, inbox, measure, theatre }) {
  const { history } = sent;
  const first = history[0]?.turnNumber;
  if (!first || sent.recalledHistory || sent.recalledExperience || sent.recallFollowup) return;
  const index = rows.findIndex(row => row.turnNumber > 0 && row.turnNumber < first);
  if (index < 0) return;
  const original = measure(content);
  const compact = row => compactRow(row, theatre);
  const short = history.map(compact);
  const text = JSON.stringify({ ...sent, history: short });
  const cost = measure(text);
  const saving = original.initial - cost.initial;
  if (saving <= 0 || cost.correction > original.correction) return;
  const simple = { content: text, history };
  const stride = pageStride(saving, original.initial, history.length);
  const count = (first - 1) % stride;
  if (!count) return simple;
  const earlier = rows.slice(index, index + count);
  if (earlier.length !== count || !earlier.every(({ turnNumber }, i) =>
    turnNumber === first - 1 - i && inbox.has(turnNumber))) return simple;
  earlier.reverse();
  const padded = JSON.stringify({ ...sent, history: [...earlier.map(compact), ...short] });
  const total = measure(padded);
  if (total.initial > original.initial || total.correction > original.correction) return simple;
  return { content: padded, history: [...structuredClone(earlier), ...history] };
}

// Preserve the actual post-supplement envelope. An old exchange has priority
// over page alignment, but cannot create a new invitation to read further.
export function recallPage({ content, rows, inbox, measure, room, windowStart, extra, isStart, theatre }) {
  const { current, recalledHistory, ...background } = JSON.parse(content);
  const { history } = background;
  const first = history[0]?.turnNumber;
  if (!first || background.recalledExperience || recalledHistory.some(isStart)) return;
  const original = measure(content);
  const compact = row => compactRow(row, theatre);
  const recent = history.map(compact);
  const recallHint = '这是当时的经历，未必和眼下有关，也不代表现状。';
  const old = [...recalledHistory].sort((a, b) => a.turnNumber - b.turnNumber);
  function fit(recalled, earlier = []) {
    const text = JSON.stringify({ ...background, history: earlier.map(compact).concat(recent),
      recallHint, recalledHistory: recalled, current });
    const cost = measure(text);
    if (cost.initial >= original.initial || cost.initial > room
      || cost.correction > Math.min(room, original.correction)) return;
    return { content: text, history: earlier.concat(history), recalledHistory: recalled,
      saving: original.initial - cost.initial };
  }
  let page;
  if (extra && !old.some(r => r.turnNumber === extra.turnNumber)
    && !history.some(r => r.turnNumber === extra.turnNumber) && !isStart(extra)) {
    page = fit([...old, extra].sort((a, b) => a.turnNumber - b.turnNumber));
  }
  page ??= fit(old);
  if (!page) return;

  // Try the old left edge and page boundaries, not one long encoding per turn.
  const stride = pageStride(page.saving, original.initial, history.length);
  const displaced = Math.max(0, first - windowStart);
  const aligned = displaced + (first - displaced - 1) % stride;
  const earlier = [];
  const start = rows.findIndex(row => row.turnNumber < first);
  if (start < 0) return page;
  for (let i = start; i < rows.length && earlier.length < aligned; i++) {
    const row = rows[i];
    if (row.turnNumber !== first - earlier.length - 1 || !inbox.has(row.turnNumber)
      || page.recalledHistory.some(r => r.turnNumber === row.turnNumber)) break;
    earlier.push(row);
  }
  for (const count of new Set([earlier.length, displaced, (first - 1) % stride])) {
    if (!count || count > earlier.length) continue;
    const padded = fit(page.recalledHistory, earlier.slice(0, count).reverse());
    if (padded) return padded;
  }
  return page;
}
