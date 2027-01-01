// Only a deliberate switch may overwrite a value saved in another window.
export function createActionChoicesPreference(save) {
  let pending;
  let unconfirmed = false;
  async function write(payload) {
    const response = await save(payload);
    const enabled = response?.prefs?.showActionChoices;
    if (typeof enabled !== 'boolean' || ('showActionChoices' in payload && enabled !== payload.showActionChoices))
      throw new Error('宿主未确认推荐行动设置，请重新读取。');
    return enabled;
  }
  return {
    get pending() { return pending; },
    get unconfirmed() { return unconfirmed; },
    async hydrate(prefs, local) {
      if (pending) return pending;
      unconfirmed = false;
      if (!prefs && local === false) {
        unconfirmed = true;
        throw new Error('未能核实推荐行动设置，请重新读取。');
      }
      if (typeof prefs?.showActionChoices === 'boolean') return prefs.showActionChoices;
      if (local !== false) return true;
      pending = write({ initializeActionChoices: false }).catch(error => {
        unconfirmed = true;
        throw error;
      }).finally(() => { pending = undefined; });
      return pending;
    },
    toggle(current) {
      if (!pending) pending = write({ showActionChoices: current === false }).then(enabled => {
        unconfirmed = false;
        return enabled;
      }).finally(() => { pending = undefined; });
      return pending;
    },
  };
}
