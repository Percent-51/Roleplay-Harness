import { createToolRegistry } from '../../harness-v1/tools.mjs';
import { checkAbort, fail } from './protocol.mjs';

const toolId = 'materials.query';
const manifest = {
  agents: ['host', 'adjudicate', 'actor', 'narrate'].map(id => ({id, tools:[toolId]})),
  tools: [{id:toolId, description:'按当前岗位的资料读权查询本轮版本。', inputSchema:{
    type:'object', additionalProperties:false, required:['queries'], properties:{queries:{type:'array'}},
  }}],
};

// 按一次 ask 绑定 Materials 和实际接收者，模型参数里没有身份或工具 ID。
export async function dispatchMaterialQuery({materials,receiver,signal,queries,callId,issuedVersion}) {
  let executionError;
  const registry = createToolRegistry({manifest, toolImplementations:new Map([[toolId, ({queries})=>{
    try {
      checkAbort(signal);
      // 执行前用单项同一套规则校验整批；后来一项失败不能提前授知。
      for (const query of queries) materials.validateQuery(receiver,query,issuedVersion);
      // 批内合法阅知不使其他已核为接收版本的请求过期。
      return queries.map(query=>({question:query.question,
        result:materials.query(receiver,{...query,version:materials.version})}));
    } catch (error) {
      executionError=error;
      throw error;
    }
  }]])});

  const record=await registry.dispatch({agentId:receiver.role,callId,toolId,args:{queries}});
  if (record.status!=='ok') {
    if (executionError) throw executionError; // 保留原 CooperativeError 和详细原因。
    fail('MATERIAL_QUERY_DISPATCH_FAILED',record.message,{toolId,code:record.code});
  }
  checkAbort(signal);
  return {replies:record.result,toolId};
}
