/** Unit-only host coordinator; production binds its own workspace persistence queue. */
export function createTestWorkspaceCoordinator() {
  const queues = new Map();
  return ({ workspaceId }, task) => {
    const prior = queues.get(workspaceId) ?? Promise.resolve();
    const result = prior.then(task);
    queues.set(workspaceId, result.catch(() => {}));
    return result;
  };
}
