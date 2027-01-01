import { prepareMaterialHandoff } from '../handoff.mjs';

function invalid(message) {
  throw Object.assign(new Error(`curator request: ${message}`), { code: 'AG_CURATOR_REQUEST_INVALID' });
}

/** 声明资源由既有 program services 授权；不使用 tools、模型或 store。 */
export function execute(packet, services) {
  const users = packet.messages?.filter(message => message.role === 'user');
  if (!users || users.length !== 1 || typeof users[0].content !== 'string') {
    invalid('expected exactly one JSON user message');
  }
  const request = JSON.parse(users[0].content);
  const keys = ['contract', 'originalInput', 'front', 'conversation'];
  if (request === null || typeof request !== 'object' || Array.isArray(request) ||
      keys.some(key => !Object.hasOwn(request, key)) || Object.keys(request).some(key => !keys.includes(key)) ||
      request.contract !== 'ag-curator-request@1') {
    invalid('expected exact ag-curator-request@1 fields');
  }
  const baseVersion = packet.context?.baseVersion;
  if (!Number.isSafeInteger(baseVersion) || baseVersion < 0) invalid('missing or invalid context.baseVersion');
  const material = prepareMaterialHandoff({
    front: request.front, originalInput: request.originalInput, conversation: request.conversation,
    recentTurns: request.conversation.slice(-2),
    content: services.resources.readPackage('content.json'),
    initial: services.resources.readPackage('initial-state.json')
  });
  material.acceptance = { baseVersion, meaning: 'accepted-store-version' };
  return { text: JSON.stringify(material) };
}
