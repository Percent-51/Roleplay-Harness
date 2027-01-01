/** Returned private methods for the existing authenticated model settings owner to mount. */
export function projectNormalModelApplication(owner) {
  if (!owner || ['read', 'saveDefault', 'applyDefault', 'retire'].some(key => typeof owner[key] !== 'function')) {
    throw new TypeError('NORMAL_MODEL_APPLICATION_OWNER_REQUIRED');
  }
  return Object.freeze({
    readDefault: () => owner.read(),
    saveDefault: (request, controls) => owner.saveDefault(request, controls),
    applyDefault: (request, controls) => owner.applyDefault(request, controls),
  });
}
