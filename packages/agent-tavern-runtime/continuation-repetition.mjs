// 设计参考 Shikasar7 / CicaTavern server/whole.mjs:goesRound（AGPL-3.0-only）。
// 独立实现：连续三份尾段才熔断，短对白和不同键的状态列表不触发。
export function repeatedContinuationTail(text) {
  const value = text.trimEnd();
  for (let size = 40; size <= Math.min(800, Math.floor(value.length / 3)); size++) {
    const tail = value.slice(-size);
    if (value.slice(-size * 2, -size) === tail && value.slice(-size * 3, -size * 2) === tail) return true;
  }
  return false;
}
