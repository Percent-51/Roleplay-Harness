import { fields, hostError } from './batch1-02-host-support.mjs';
import { personalMemoryApplies } from '../memory-service/personal/index.mjs';

// The caller selects the management surface. A play binding never carries author authority.
export async function managementView(method, input, scope, personal, workshop) {
  const domain = workshop ? 'workshop' : 'personal';
  const collections = workshop ? ['habits','style','memo'] : ['preferences','workPreferences'];
  const fail = () => { throw hostError('MEMORY_INPUT', '请从对应的管理入口读取记忆'); };
  if (method === 'describe') return { contractVersion:'rph-memory@1', domain, collections };
  fields(input, ['collection','query','offset','limit','id', ...(workshop ? ['scope'] : ['bindingId','domain'])]);
  const { collection, query = '', offset = 0, limit = 30 } = input;
  if (!collections.includes(collection) || !['list','get'].includes(method) || typeof query !== 'string' ||
      !Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 50) fail();
  const item = row => ({ id:row.id, revision:String(row.revision ?? row.updatedAt ?? row.id), collection, domain,
    entryRole:row.kind ?? row.category, title:row.title ?? row.tags?.join('、') ?? '', displayText:row.text,
    origin:workshop ? 'author' : 'user', status:'active', sources:[], controls:{ actions:[], displayPinned:!!row.pinned } });
  if (workshop && collection !== 'habits') {
    const result = await workshop.authorMemory({ scope, action:'list', params:{ scope:collection === 'style' ? 'author' : 'work', query,offset,limit } });
    return { total:result.total, items:result.items.map(item), hasMore:offset + limit < result.total };
  }
  const rows = personal.list({ query }).entries.filter(row => {
    if (workshop) return row.category === 'workshop-habit' && personalMemoryApplies(row, 'workshop');
    if (collection === 'workPreferences') return row.source?.scope === 'work' && personalMemoryApplies(row, 'writing', scope);
    return personalMemoryApplies(row, 'writing');
  });
  if (method === 'get') return item(rows.find(row => row.id === input.id) ?? fail());
  return { total:rows.length, items:rows.slice(offset,offset + limit).map(item), hasMore:offset + limit < rows.length };
}
