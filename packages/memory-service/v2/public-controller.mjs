import { memoryV2Error } from './scope.mjs';

const projectStatus = ({ stamp, ...status }) => structuredClone(status);
const exact = (input, keys) => {
  if (!input || Array.isArray(input) || typeof input !== 'object'
    || Object.keys(input).sort().join(',') !== [...keys].sort().join(',')) {
    throw memoryV2Error('MEMORY_V2_PUBLIC_INPUT', '控制动作只接受本范围规定字段，不接受页面scope或凭据');
  }
  if (keys.includes('expectedRevision') && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)) {
    throw memoryV2Error('MEMORY_V2_PUBLIC_INPUT', '请使用刚读取的准确控制修订');
  }
};

/** Register only these methods as authenticated UI handlers; never expose prepare/finish/proof. */
export function createMemoryV2PublicController({ control, port, assertAccess } = {}) {
  if (!control || ['status', 'setGlobalEnabled', 'setSessionEnabled', 'setBlocked', 'clear'].some(name => typeof control[name] !== 'function')
    || typeof port?.readTransparency !== 'function' || typeof assertAccess !== 'function') {
    throw memoryV2Error('MEMORY_V2_PUBLIC_BINDING', '面板需要宿主绑定控制、透明读口及原认证许可');
  }
  const action = async (input, keys, run) => {
    const owned = structuredClone(input);
    exact(owned, keys); await assertAccess(); return projectStatus(await run(owned));
  };
  return Object.freeze({
    async read() { await assertAccess(); return { format: 'memory-v2-control-panel@1',
      control: projectStatus(await control.status()), recall: port.readTransparency() }; },
    setGlobalEnabled: input => action(input, ['enabled', 'expectedRevision'], value => control.setGlobalEnabled(value)),
    setSessionEnabled: input => action(input, ['enabled', 'expectedRevision'], value => control.setSessionEnabled(value)),
    setBlocked: input => action(input, ['ref', 'blocked', 'expectedRevision'], value => control.setBlocked(value)),
    clear: input => action(input, ['expectedRevision'], value => control.clear(value)),
  });
}
