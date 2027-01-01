import {validateDeterministicDeclarations} from './deterministic-gauges.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const reject = (code, message, path) => ({ok: false, error: {code, message, path}});
const exactFields = (value, fields) => Object.keys(value).every(key => fields.includes(key)) &&
  fields.every(key => Object.hasOwn(value, key));
const freeze = value => {
  for (const child of Object.values(value)) if (object(child) || Array.isArray(child)) freeze(child);
  return Object.freeze(value);
};

/** 只映射作者已声明的硬账规则；不执行、不提交，也不读取自然正文。 */
export function createGaugeTools(work) {
  validateDeterministicDeclarations(work);
  const gauges = new Set((work.gauges ?? []).map(row => row.id));
  const rules = (work.rules ?? []).map(({target, source, delta}) => ({target, source, delta}));
  const tools = rules.length ? [{
    type: 'function',
    function: {
      name: 'applyGaugeDelta',
      description: '只提议作者已声明的数值规则；target/source/delta 必须精确匹配同一条 rules。',
      strict: true,
      parameters: {
        type: 'object',
        properties: {
          target: {type: 'string', enum: [...new Set(rules.map(row => row.target))]},
          source: {type: 'string', enum: [...new Set(rules.map(row => row.source))]},
          delta: {type: 'number', enum: [...new Set(rules.map(row => row.delta))]},
        },
        required: ['target', 'source', 'delta'],
        additionalProperties: false,
      },
    },
  }] : [];
  freeze(tools);

  function validateCall(call) {
    if (!object(call) || !exactFields(call, ['name', 'arguments']))
      return reject('GAUGE_TOOL_CALL_INVALID', '工具调用只接受必填 name/arguments', 'call');
    if (call.name !== 'applyGaugeDelta')
      return reject('GAUGE_TOOL_UNKNOWN', '未声明此硬账工具', 'name');
    if (!rules.length)
      return reject('GAUGE_TOOL_DISABLED', '当前作品未声明可提议的硬账规则', 'arguments');

    let args = call.arguments;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); }
      catch (error) { return reject('GAUGE_TOOL_ARGUMENTS_INVALID', error.message, 'arguments'); }
    }
    if (!object(args) || !exactFields(args, ['target', 'source', 'delta']))
      return reject('GAUGE_TOOL_ARGUMENTS_INVALID', '参数只接受必填 target/source/delta', 'arguments');
    for (const field of ['target', 'source']) {
      if (typeof args[field] !== 'string' || !args[field].trim())
        return reject('GAUGE_TOOL_VALUE_INVALID', '须为非空字符串', `arguments.${field}`);
    }
    if (typeof args.delta !== 'number' || !Number.isFinite(args.delta) || args.delta === 0)
      return reject('GAUGE_TOOL_VALUE_INVALID', '须为非零有限数值', 'arguments.delta');
    if (!gauges.has(args.target))
      return reject('GAUGE_SOURCE_UNDECLARED', '目标须为作品已声明的数值量', 'arguments.target');
    const rule = rules.find(row => row.target === args.target && row.source === args.source);
    if (!rule)
      return reject('GAUGE_SOURCE_UNDECLARED', '目标与来源须匹配作品已声明的规则', 'arguments.source');
    if (args.delta !== rule.delta)
      return reject('GAUGE_DELTA_INVALID', '增量须精确等于同一条作者规则', 'arguments.delta');
    return {ok: true, proposal: {target: rule.target, source: rule.source, delta: rule.delta}};
  }

  return Object.freeze({tools, validateCall});
}
