/** 自有已审程序执行口，与 model backend 分离；不是敌意 JavaScript 沙箱。 */
import { ContractError } from './contracts.mjs';
import { normalizeCodePath } from './loader.mjs';
import { cloneJson, readonlyJson } from './execution-coordinator.mjs';

const serviceLifecycles = new WeakMap();

export function createProgramServices({ agent, resources, dispatchTool }) {
  const granted = new Set((agent.resources ?? []).map(normalizeCodePath));
  const lifecycle = { open: true, pending: [], failure: null };
  function allowed(relativePath) {
    if (typeof relativePath !== 'string' || !granted.has(normalizeCodePath(relativePath))) {
      throw new ContractError('resource_not_allowed', `agent "${agent.id}" has no declared resource "${relativePath}"`);
    }
    return normalizeCodePath(relativePath);
  }
  const services = Object.freeze({
    resources: Object.freeze({
      list: () => Object.freeze([...granted]),
      readText: (file) => resources.readText(allowed(file)),
      readPackage: (file) => readonlyJson(resources.readPackage(allowed(file)))
    }),
    tools: Object.freeze({
      call(toolId, args = {}) {
        if (!lifecycle.open) {
          return Promise.reject(new ContractError('program_closed', 'this program has finished; its tool service is closed'));
        }
        const pending = (async () => {
          try {
            return readonlyJson(await dispatchTool(toolId, cloneJson(args, 'tool_input_invalid')));
          } catch (error) {
            lifecycle.failure ??= { cause: error };
            throw error;
          }
        })();
        lifecycle.pending.push(pending);
        pending.catch(() => {});
        return pending;
      }
    })
  });
  serviceLifecycles.set(services, lifecycle);
  return services;
}

export async function executeProgram({ agent, execute, packet, services }) {
  if (typeof execute !== 'function') {
    throw new ContractError('program_implementation_invalid', `program "${agent.id}" has no loaded implementation`);
  }
  let output;
  let failure = null;
  const lifecycle = serviceLifecycles.get(services);
  try {
    output = await execute(packet, services);
  } catch (cause) {
    failure = { cause };
  } finally {
    if (lifecycle) lifecycle.open = false;
  }
  if (lifecycle) {
    await Promise.allSettled(lifecycle.pending);
    failure ??= lifecycle.failure;
  }
  if (failure !== null) {
    const { cause } = failure;
    const error = new ContractError('program_execution_failed', `program "${agent.id}" failed: ${cause?.message ?? String(cause)}`, { agentId: agent.id });
    error.cause = cause;
    throw error;
  }
  if (output === null || typeof output !== 'object' || Array.isArray(output) ||
      typeof output.text !== 'string' || output.text.trim() === '' || Object.hasOwn(output, 'toolRequests')) {
    throw new ContractError('program_output_invalid', `program "${agent.id}" must return non-empty text, not model tool requests`);
  }
  return { text: output.text };
}
