import { estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';

// Estimate one complete assistant action, not an entire batch or the size of its result.
export function estimateToolCallTokens({ id, name, input }) {
  const call = { id, type: 'function', function: { name, arguments: JSON.stringify(input) } };
  return estimateWorldBookTokens(JSON.stringify({ role: 'assistant', content: null, tool_calls: [call] }));
}
