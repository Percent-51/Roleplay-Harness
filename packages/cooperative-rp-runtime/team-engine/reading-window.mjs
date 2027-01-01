// 不保存工具正文。只认本人已成功读取的编号，逐项重过本轮的可见性和撤销检查。
export function readingWindow(turns, actorId, handlers, trustedStatements, currentTurn) {
  const recent = [], seen = new Set();
  let budget = 2400, checks = 8;
  for (const turn of turns.slice(-6).reverse()) {
    const owners = actorId ? trustedStatements(turn).filter(row => row.actorId === actorId) : [turn.arbiter];
    for (const owner of owners) for (const trace of (owner?.toolTrace ?? []).slice(-8).reverse()) {
      if (!trace.ok || !['setting.read', 'memory.readTurn'].includes(trace.name)) continue;
      const read = handlers[trace.name];
      if (!read) continue;
      const setting = trace.name === 'setting.read';
      const ids = setting ? trace.entryIds ?? [] : [trace.args?.turnNumber];
      for (const id of ids) {
        const key = trace.name + ':' + id;
        if (seen.has(key) || !id) continue;
        seen.add(key);
        if (checks === 0) return recent;
        checks--;
        const source = setting ? { id } : { turnNumber: Number(id) };
        const fresh = currentTurn - turn.turnNumber < 2;
        const value = read(setting ? { ...source, limit: fresh ? 1600 : 1 } : source);
        if (!value?.ok || value.alreadyInjected) continue;
        const item = { ...source, readAt: turn.turnNumber };
        if (fresh) {
          const passage = setting ? { text: value.text, nextOffset: value.nextOffset } : value;
          if (JSON.stringify(passage).length + 128 <= budget) item.passage = passage;
        }
        const size = JSON.stringify(item).length + 1;
        if (size > budget) continue;
        budget -= size;
        recent.push(item);
      }
    }
  }
  return recent;
}
