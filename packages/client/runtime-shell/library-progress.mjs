const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const text = value => typeof value === 'string' && value.trim() ? value : null;
const time = value => text(value) && Number.isFinite(Date.parse(value)) ? value : null;

/** Missing statistics stay unknown; neither revision nor catalog size is progress. */
export function sessionProgress(row) {
  return {
    turnCount: count(row?.turnCount), messageCount: count(row?.messageCount),
    lastTime: time(row?.lastSavedAt) ?? time(row?.updatedAt) ?? time(row?.lastActivityAt),
    timeLabel: time(row?.lastSavedAt) ? '存档更新' : '最后活动',
    progress: text(row?.progressLabel),
  };
}

export function progressText(value) {
  const number = (value, unit) => value === null ? '未记录' : `${value} ${unit}`;
  return { turns: number(value.turnCount, '轮'), messages: number(value.messageCount, '条'),
    lastTime: value.lastTime ? new Date(value.lastTime).toLocaleString('zh-CN', { hour12: false }) : '未记录',
    progress: value.progress ?? '未记录', timeLabel: value.timeLabel };
}
