import { isDeepStrictEqual } from 'node:util';
import { createPlayResearchTools } from '../web-research-plugin/index.mjs';
import { readQuarantinedMaterial } from '../publication-guard/quarantined-reader.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

const releaseGenres = new Map([
  ['agent-tavern:lantern-inn', 'mystery'], ['agent-tavern:midnight-line', 'suspense'],
  ['cooperative-rp-runtime:apocalypse-edge-v3', 'general'],
]);
const invalid = () => hostError('WEB_RECEIPT_INVALID', '来源已过期或与当前存档不符，请重新查证');
function project(receiptId, { citations }) {
  const quote = text => readQuarantinedMaterial({ sourceId:receiptId, kind:'web', text }).text;
  const rows = citations.map(({ title, excerpt, ...source }) => ({ ...source, title:quote(title), excerpt:quote(excerpt) }));
  const { title, excerpt, sourceUrl, cached } = rows[0];
  return { receiptId, title, excerpt, sourceUrl, cached, citations:rows, ...('query' in rows[0] && { results:rows }),
    trust:'untrusted', executable:false, writable:false };
}

export function createPlayResearch(service, genreFor = ({runtimeId,workId}) => releaseGenres.get(`${runtimeId}:${workId}`)) {
  function context({ runtimeId, workId, sessionId }) {
    return { scene:'play', runtimeId, workId, sessionId, genre:genreFor({runtimeId,workId}) };
  }
  function tools(scope, signal) {
    const ctx = context(scope);
    let remaining = 2;
    return Object.fromEntries(createPlayResearchTools(service, { ...ctx, signal }).map(tool => [tool.name, {
      ...tool,
      async execute(input) {
        if (remaining-- <= 0) return { recoverableTool:true, code:'WEB_TURN_LIMIT' };
        fields(input, Object.keys(tool.parameters.properties), 'WEB_INPUT');
        const value = await tool.execute(input);
        if (value.recoverableTool) return value;
        if (!value.receiptId) return { recoverableTool:true, code:'WEB_NO_SOURCES', message:'没有可核实的来源' };
        const verified = service.verifyReceipt(value, ctx);
        if (!verified) throw invalid();
        return project(value.receiptId, verified);
      },
    }]));
  }
  return { tools, rpc(scopeFor) {
    async function run({bindingId,...input}, name) {
      const scope = scopeFor(bindingId);
      const tool = tools(scope)[name];
      if (!tool) {
        const {code,message} = service.settings.authorize(context(scope));
        throw hostError(code,message);
      }
      const result = await tool.execute(input);
      scopeFor(bindingId);
      if (result.recoverableTool) throw hostError(result.code,result.message);
      return result;
    }
    return {
      playSearch: input => run(input, 'web_search'), playFetch: input => run(input, 'web_fetch'),
      verifyPlayReceipt(input) {
        fields(input,['bindingId','result']);
        const ctx = context(scopeFor(input.bindingId));
        const id = input.result?.receiptId, row = service.receipt(id, ctx);
        if (!row || !isDeepStrictEqual(input.result, project(id,row))) throw invalid();
        return { scope:row.scope, citations:input.result.citations };
      },
    };
  } };
}
