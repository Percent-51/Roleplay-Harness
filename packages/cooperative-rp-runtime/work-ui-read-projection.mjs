// Current committed read-side adapter. Rendering, MVU execution and transport stay with the host.
const clone = value => structuredClone(value);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

/** Map one granted UI view to traditional template and MVU-shaped read data, never write state. */
export function createWorkUiReadProjection({ client, viewId, project = data => data }) {
  if (typeof client?.read !== 'function' || typeof viewId !== 'string' || !viewId.trim() || typeof project !== 'function')
    fail('WORK_UI_PROJECTION_INVALID', '须提供已有UI客户端、读面身份与变量映射');
  return {
    async read() {
      const view = await client.read(viewId);
      // The existing client validates binding/view/version. A mapper sees only its granted data.
      const variables = project(clone(view.data));
      if (!variables || typeof variables !== 'object' || Array.isArray(variables))
        fail('WORK_UI_PROJECTION_INVALID', '传统变量读面须映射成对象');
      return { binding: clone(view.binding), version: view.version,
        variableState: clone(variables), stat_data: clone(variables) };
    },
  };
}
