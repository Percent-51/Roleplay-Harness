export function createSaveController({ request, onPending, onSuccess, onError }) {
  let pending = null;
  return {
    pending: () => pending,
    async save(payload) {
      if (pending) return { duplicate: true, requestCount: 0 };
      pending = payload;
      onPending?.(true, payload);
      try {
        const body = await request(payload);
        onSuccess?.(body, payload);
        return { duplicate: false, ok: true, body, requestCount: 1, payload };
      } catch (error) {
        onError?.(error, payload);
        return { duplicate: false, ok: false, error, requestCount: 1, payload };
      } finally {
        pending = null;
        onPending?.(false, payload);
      }
    }
  };
}
