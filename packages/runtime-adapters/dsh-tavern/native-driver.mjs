import { runtimeError } from './adapter.mjs';

export function createNativeDriver({ service, api } = {}) {
  let active = null, managerTicket = null, explicitManagerTicket = null, managerOpeningUnknown = false;
  let managerGeneration = 0;
  let explicitManagerLifecycle = false;
  async function managerClosed() {
    const ticket = explicitManagerTicket || managerTicket;
    managerTicket = null; explicitManagerTicket = null; managerOpeningUnknown = false;
    managerGeneration++;
    await service.browserProxy?.revoke(ticket);
    return { status: 'closed' };
  }
  function ticketUrl(ticket) {
    if (typeof ticket !== 'string' || !ticket) throw runtimeError('DSHT_NATIVE_REPLY', '原生管理票据回执无效');
    if (service.browserProxy) return service.browserProxy.issue(ticket);
    const url = new URL(service.webUrl);
    url.hash = new URLSearchParams({ 'harness-view': ticket }).toString();
    return url.href;
  }
  async function issue(identity) {
    const { ticket } = await api.bridge({ method: 'issue', identity });
    await service.browserProxy?.revoke(active?.ticket);
    active = { ...identity, ticket };
    return { sessionId: identity.sessionId, url: await ticketUrl(ticket), status: 'mounting' };
  }
  function viewIdentity(input) {
    if (!active || active.workId !== input.workId || active.sessionId !== input.sessionId) throw runtimeError('DSHT_VIEW_IDENTITY', '原生驱动的活动身份不匹配');
    return active;
  }
  return {
    async getHomeUrl() {
      const generation = managerGeneration;
      const { ticket } = await api.bridge({ method: 'managerHome' });
      if (generation === managerGeneration) {
        if (managerTicket !== ticket) await service.browserProxy?.revoke(managerTicket);
        managerTicket = ticket;
      } else if (service.browserProxy) throw runtimeError('DSHT_STALE_VIEW', '原生管理入口已换代');
      return ticketUrl(ticket);
    },
    async openManager() {
      explicitManagerLifecycle = true;
      managerGeneration++;
      managerOpeningUnknown = true;
      try {
        const { ticket } = await api.bridge({ method: 'openManager' });
        explicitManagerTicket = ticket; managerOpeningUnknown = false;
        if (managerTicket !== ticket) await service.browserProxy?.revoke(managerTicket);
        const url = await ticketUrl(ticket);
        return { status: 'mounting', url };
      } catch (error) {
        if (['DSHT_VIEW_ACTIVE', 'DSHT_MANAGER_ACTIVE'].includes(error.code)) managerOpeningUnknown = false;
        throw error;
      }
    },
    async closeManager() {
      if (explicitManagerLifecycle || managerOpeningUnknown || explicitManagerTicket) {
        const status = await api.bridge({ method: 'managerStatus' });
        if (!status || typeof status.reserved !== 'boolean' || typeof status.attached !== 'boolean'
          || !(status.ticket === null || (typeof status.ticket === 'string' && status.ticket))) {
          throw runtimeError('DSHT_NATIVE_REPLY', '原生管理活动状态回执无效，不能确认关闭');
        }
        if (status.ticket === null) {
          if (status.reserved || status.attached) throw runtimeError('DSHT_NATIVE_REPLY', '原生管理仍有活动但缺少票据，不能确认关闭');
          return managerClosed();
        }
        // managerHome may create a new, unused catalog ticket after our close.
        // No reservation or attachment means no explicit lifecycle remains;
        // confirm our close without claiming or revoking that catalog ticket.
        if (!status.reserved && !status.attached) return managerClosed();
        if ((!explicitManagerTicket && !managerOpeningUnknown)
          || (explicitManagerTicket && status.ticket !== explicitManagerTicket)) {
          throw runtimeError('DSHT_MANAGER_IDENTITY', '原生管理已属于其他票据，不能替换关闭目标');
        }
        explicitManagerTicket = status.ticket;
      }
      const ticket = explicitManagerTicket || managerTicket;
      if (!ticket) throw runtimeError('DSHT_MANAGER_UNOPENED', '尚未取得原生管理入口');
      const result = await api.bridge({ method: 'closeManager', ticket });
      if (result?.status !== 'closed') throw runtimeError('DSHT_NATIVE_REPLY', '原生管理保存脱离未完成');
      return managerClosed();
    },
    async managerActive() {
      // Initial boot can fail before the official CLI issues its URL. No
      // manager entry can have been issued then; allow the owning service's
      // normal IPC shutdown instead of calling an unauthenticatable API.
      if (service?.webUrl === null) return false;
      const status = await api.bridge({ method: 'managerStatus' });
      if (!status || typeof status.reserved !== 'boolean' || typeof status.attached !== 'boolean'
        || !(status.ticket === null || (typeof status.ticket === 'string' && status.ticket))
        || (status.ticket === null && (status.reserved || status.attached))) {
        throw runtimeError('DSHT_NATIVE_REPLY', '原生管理活动状态回执无效，不能确认停止');
      }
      return status.attached || status.reserved;
    },
    async listWorks() {
      const result = await api.rpc('listCards');
      if (!Array.isArray(result.cards)) throw runtimeError('DSHT_NATIVE_REPLY', '原生人物卡目录缺少cards数组');
      return result.cards.map(card => {
        if (card.readError) throw runtimeError('DSHT_CARD_READ', `原生人物卡读取失败：${card.path}`);
        return { workId: card.path, title: card.name, canEdit: true,
          ...(typeof card.description === 'string' ? { description: card.description } : {}) };
      });
    },
    async listSessions({ workId }) {
      const result = await api.rpc('listSessions');
      if (!Array.isArray(result.sessions)) throw runtimeError('DSHT_NATIVE_REPLY', '原生目录缺少sessions数组');
      return result.sessions.filter(row => row.cardPath === workId && ['story', 'script'].includes(row.mode || 'story')).map(row => ({
        workId, sessionId: row.sessionId, title: row.title || row.cardName || row.sessionId,
        ...(typeof row.updatedAt === 'string' ? { updatedAt: row.updatedAt } : {}),
      }));
    },
    async open({ workId, intent, sessionId }) {
      let nativeSessionId = sessionId;
      if (intent !== 'resume') {
        const created = await api.bridge({ method: 'createSession', ...(intent === 'edit' ? { intent: 'edit' } : {}) });
        if (typeof created?.sessionId !== 'string' || !created.sessionId) throw runtimeError('DSHT_NATIVE_REPLY', '原生SessionController未返回会话身份');
        nativeSessionId = created.sessionId;
        if (intent === 'edit') await api.rpc('startChat', {
          path: workId, sessionId: nativeSessionId, mode: 'card',
          cardTask: 'edit', openingId: '', preparationId: '', userName: '你', requestMode: 'dsh',
        });
      }
      return issue({ workId, sessionId: intent === 'edit' ? null : nativeSessionId, nativeSessionId, intent });
    },
    async reattach(input) {
      const identity = viewIdentity(input);
      return issue({ workId: identity.workId, sessionId: identity.sessionId, nativeSessionId: identity.nativeSessionId, intent: ['new', 'cancelled'].includes(identity.intent) ? identity.intent : 'resume' });
    },
    async confirmOpen(input) {
      const view = viewIdentity(input);
      try {
        const result = await api.bridge({ method: 'confirm', ticket: view.ticket });
        if (view.intent === 'new') view.intent = 'resume';
        return result;
      } catch (error) {
        if (error.code === 'DSHT_OPENING_CANCELLED') view.intent = 'cancelled';
        throw error;
      }
    },
    async close(input) {
      const view = viewIdentity(input);
      const result = await api.bridge({ method: 'close', ticket: view.ticket });
      if (result?.status !== 'closed') throw runtimeError('DSHT_NATIVE_REPLY', '原生保存脱离未完成');
      await service.browserProxy?.revoke(view.ticket);
      active = null;
      return result;
    },
    async importCard({ bytes, payload, fileName, password }) {
      if (payload === undefined && typeof fileName === 'string' && /\.(dshcard|charx)$/i.test(fileName)) {
        const { uploadId } = await api.importCard(bytes);
        return api.rpc('importCardUpload', { uploadId, name: fileName,
          ...(password === undefined ? {} : { password }) });
      }
      const card = payload === undefined ? JSON.parse(Buffer.from(bytes).toString('utf8')) : payload;
      return api.rpc('importCard', { payload: card });
    },
  };
}
