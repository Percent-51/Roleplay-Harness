import { copy, fail, keys } from './protocol.mjs';

const invalid = message => fail('STORY_CLOCK_INVALID', message);
const MIN_TIME = -62167219200000, MAX_TIME = 253402300799999;

// Civil story dates, represented through UTC arithmetic; never reads the host clock/timezone.
export function createStoryClock(value) {
  keys(value, ['date', 'time', 'worldMinute'], 'storyClock');
  if (typeof value.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
      typeof value.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.time))
    invalid('须提供有效剧情日期与HH:mm时刻');
  const midnight = Date.parse(`${value.date}T00:00:00Z`);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== value.date)
    invalid('剧情日期无效');
  const worldMinute = value.worldMinute === undefined ? 0 : value.worldMinute;
  if (!Number.isSafeInteger(worldMinute) || worldMinute < 0) invalid('起点须对应非负整数世界分钟');
  const [hours, minutes] = value.time.split(':').map(Number);
  const origin = midnight + (hours * 60 + minutes) * 60000;
  const binding = Object.freeze({ date: value.date, time: value.time, worldMinute });
  return {
    binding,
    at(currentMinute) {
      if (!Number.isSafeInteger(currentMinute) || currentMinute < 0) invalid('须用原世界的非负整数分钟');
      const ms = origin + (currentMinute - worldMinute) * 60000;
      if (!Number.isSafeInteger(ms) || ms < MIN_TIME || ms > MAX_TIME) invalid('剧情时钟超出四位年日期范围');
      const iso = new Date(ms).toISOString();
      return copy({ date: iso.slice(0, 10), time: iso.slice(11, 16), worldMinute: currentMinute,
        dayOffset: Math.floor((ms - midnight) / 86400000) });
    },
  };
}
