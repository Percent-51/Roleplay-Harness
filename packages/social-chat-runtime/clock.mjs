/** 倒计时只取明确 ISO 截止与虚拟时钟；分钟进位，完整剩余天舍去。 */
export function countdownValue(countdown, virtualTime, { min = 0, max = Infinity } = {}) {
  if (!['minutes', 'days'].includes(countdown.unit)) throw new RangeError('倒计时单位必须是minutes或days');
  const current = Date.parse(virtualTime), deadline = Date.parse(countdown.deadline);
  if (!Number.isFinite(current) || !Number.isFinite(deadline)) throw new RangeError('倒计时需要有效 ISO 时间');
  const remaining = (deadline - current) / (countdown.unit === 'days' ? 86400000 : 60000);
  const value = Math.max(0, countdown.unit === 'days' ? Math.floor(remaining) : Math.ceil(remaining));
  return Math.max(min, Math.min(max, value));
}
