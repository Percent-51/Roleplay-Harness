/** Emitted once inside the original native factory. Renderer handles borrow
 * this receiver; only the original storage function owns grants/limits/queue. */
export const peerFrameStorageLeaseSource=`const storyPeerStorageLeases = new WeakMap();
  function retainStoryPeerStorage(host) {
    if (host === window) return function () {};
    let lease = storyPeerStorageLeases.get(host);
    if (!lease) {
      lease = {users:0, receive:event => forkFrameStorage.receive(event)};
      host.addEventListener('message', lease.receive);
      storyPeerStorageLeases.set(host, lease);
    }
    lease.users++;
    let released = false;
    return function () {
      if (released) return;
      released = true;
      if (--lease.users) return;
      host.removeEventListener('message', lease.receive);
      storyPeerStorageLeases.delete(host);
    };
  }
  `;

/** Narrow repair of the frozen r4 runtime, separate from the later ready/save
 * composition. Each reversible seam is exact; no source regeneration. */
export function repairFrozenStoryPeerStorage(source) {
  const seams=[
    {before:'function createStoryFrameRenderer({window: host}) {',after:peerFrameStorageLeaseSource+'function createStoryFrameRenderer({window: host}) {'},
    {before:`      const receive = event => forkFrameStorage.receive(event);
      const peer = host !== globalThis.window;
      if (peer) host.addEventListener('message', receive);`,after:'      const releaseStorage = retainStoryPeerStorage(host);'},
    {before:"        if (peer) host.removeEventListener('message', receive);",after:'        releaseStorage();'},
  ];
  let result=source;
  for(const {before,after} of seams){if(result.split(before).length!==2)throw new Error('DSHT_STORY_STORAGE_LEASE_SEAM');result=result.replace(before,after);}
  let reverted=result;
  for(const {before,after} of [...seams].reverse()){if(reverted.split(after).length!==2)throw new Error('DSHT_STORY_STORAGE_LEASE_REVERSE');reverted=reverted.replace(after,before);}
  if(reverted!==source)throw new Error('DSHT_STORY_STORAGE_LEASE_REVERSE');
  return {source:result,seams,reversedToFrozenR4Exact:true};
}
