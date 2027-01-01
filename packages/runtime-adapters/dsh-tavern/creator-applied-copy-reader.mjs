import { join, resolve, relative } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu;
const check = (condition, code, message) => {
  if (!condition) throw Object.assign(new Error(message), { code });
};
const exact = (input, keys) => check(input && typeof input === 'object' && !Array.isArray(input) &&
  same(Object.keys(input).sort(), [...keys].sort()), 'CREATOR_INPUT_INVALID', '只接受本次项目和确认头');
const readCanonical = (io, path, encoding) => {
  check(!io.lstatSync(path).isSymbolicLink(), 'CREATOR_PROJECT_SCOPE', '项目文件不得使用链接');
  return io.readFileSync(path, encoding);
};

/** Receipt paths are selectors to re-read, never constructor source or authority. */
export function findAppliedCopyProject(projectsRoot, projectId, createIO) {
  check(typeof projectsRoot === 'string' && resolve(projectsRoot) === projectsRoot && uuid.test(projectId),
    'CREATOR_PROJECT_SCOPE', '须使用宿主固定项目父目录及真实项目 ID');
  const parentIO = createIO({ dataRoot: projectsRoot });
  check(parentIO.existsSync(projectsRoot) && !parentIO.lstatSync(projectsRoot).isSymbolicLink(),
    'CREATOR_PROJECT_SCOPE', '项目父目录不存在或使用链接');
  const found = [];
  for (const name of parentIO.readdirSync(projectsRoot)) {
    if (!uuid.test(name)) continue;
    const projectRoot = join(projectsRoot, name), stat = parentIO.lstatSync(projectRoot);
    check(stat.isDirectory() && !stat.isSymbolicLink(), 'CREATOR_PROJECT_SCOPE', '项目目录不得使用链接');
    const io = createIO({ dataRoot: projectRoot });
    const header = JSON.parse(readCanonical(io, join(projectRoot, 'project.json'), 'utf8'));
    if (header.projectId === projectId) found.push({ projectRoot, io, header });
  }
  check(found.length === 1, found.length ? 'CREATOR_PROJECT_SCOPE' : 'PROJECT_NOT_FOUND', '需找到唯一真实项目头');
  return found[0];
}

export function projectAppliedCopyIdentity(value, projectId, checkpoint) {
  check(value?.projectId === projectId && same(value.checkpoint, checkpoint) && value.readOnly === true &&
    value.cold === true && value.runtimeVerified === false && typeof value.work?.workId === 'string' &&
    typeof value.work.nativeId === 'string' && Number.isSafeInteger(value.work.revision) && value.work.revision >= 0 &&
    value.returnTarget?.runtimeId === 'dsh-tavern' && value.returnTarget.intent === 'resume' &&
    typeof value.returnTarget.workId === 'string' && typeof value.returnTarget.sessionId === 'string',
  'DSHT_CREATOR_COLD_REPLY_INVALID', '原端未核同一确认的工作副本');
  return { projectId, checkpoint: structuredClone(checkpoint),
    work: { workId: value.work.workId, nativeId: value.work.nativeId, revision: value.work.revision },
    returnTarget: { runtimeId: 'dsh-tavern', workId: value.returnTarget.workId,
      sessionId: value.returnTarget.sessionId, intent: 'resume' }, readOnly: true, cold: true, runtimeVerified: false };
}

/** One original native owner; a failed release retains its real Session. */
export function createAppliedCopyNativeReader({ projectsRoot, createIO, openSession, createKeeper,
  current, readCreatorSource, readWork, materialCopy, withProfileReservation }) {
  let residual;
  return Object.freeze({
    get busy() { return Boolean(residual); },
    async read(input) {
      exact(input, ['operation', 'projectId', 'checkpoint']);
      check(input.operation === 'read-applied-copy' && uuid.test(input.projectId) &&
        input.checkpoint?.projectId === input.projectId, 'CREATOR_INPUT_INVALID', '确认头不是本项目');
      current();
      return withProfileReservation(async () => {
        current();
        if (residual) {
          check(same(residual.input, input), 'CREATOR_PROJECT_BUSY', '原冷读租约尚未收束');
          await residual.session.close();
          const prior = residual.error; residual = undefined;
          // Explicit recovery releases the prior lease; it never replaces its failure with success.
          prior.coldLeaseReleased = true;
          throw prior;
        }
        const found = findAppliedCopyProject(projectsRoot, input.projectId, createIO);
        const receiptPath = join(found.projectRoot, 'dsh-native-applied-copy.json');
        check(found.io.existsSync(receiptPath), 'DSHT_CREATOR_RECEIPT_MISSING', '原项目缺成功回执，不重新应用');
        const receiptText = readCanonical(found.io, receiptPath, 'utf8'), selectors = JSON.parse(receiptText);
        const workId = selectors.source?.workId, target = selectors.returnTarget;
        check(typeof workId === 'string' && /^cards\/[^/\\:*?"<>|\u0000-\u001f]+\.json$/u.test(workId) &&
          target?.runtimeId === 'dsh-tavern' && target.intent === 'resume' && target.workId === workId &&
          typeof target.sessionId === 'string' && target.sessionId.length > 0,
        'DSHT_CREATOR_RECEIPT_SOURCE', '成功回执没有可核的原档索引');
        const profile = JSON.parse(readCanonical(found.io, join(found.projectRoot, 'source', 'profile.json'), 'utf8'));
        // Mature open validates the whole Creator chain, takes wx owner.lock, then validates again.
        const session = openSession({ dataRoot: found.projectRoot, expected: input.checkpoint, profile,
          io: found.io, includeCurrentValues: true });
        let value, primary;
        const assertLease = () => { current(); session.exportConfirmed({ expected: input.checkpoint }); };
        try {
          assertLease();
          const observed = await readCreatorSource({ kind: 'edit', workId, sessionId: target.sessionId });
          assertLease();
          check(same(observed.creator.profile, profile), 'DSHT_CREATOR_RECEIPT_SOURCE', '原来源 profile 不等项目原 profile');
          const guardedRead = async id => { assertLease(); const row = await readWork(id); assertLease(); return row; };
          const materials = observed.nativeArtifact ? materialCopy(assertLease) : undefined;
          const keeper = createKeeper({ projectRoot: found.projectRoot, projectId: input.projectId,
            nativeSource: observed.source, originalText: observed.originalText, nativeArtifact: observed.nativeArtifact,
            origin: observed.origin, readWork: guardedRead, materialCopy: materials,
            authorize: () => { assertLease(); return true; }, withProfileReservation });
          const result = await keeper.read({ expected: input.checkpoint });
          assertLease();
          // Revalidate native Session/card/mode and complete original artifact after all keeper awaits.
          const after = await readCreatorSource({ kind: 'edit', workId, sessionId: target.sessionId });
          assertLease();
          check(same(after, observed) && readCanonical(found.io, receiptPath, 'utf8') === receiptText,
            'DSHT_CREATOR_RECEIPT_STALE', '冷读期间原来源或成功回执改变');
          const again = findAppliedCopyProject(projectsRoot, input.projectId, createIO);
          check(relative(found.projectRoot, again.projectRoot) === '' && same(again.header, found.header),
            'CREATOR_PROJECT_SCOPE', '冷读期间项目目录或头改变');
          value = projectAppliedCopyIdentity(result, input.projectId, input.checkpoint);
        } catch (error) { primary = error; }
        try { await session.close(); }
        catch (cleanupError) {
          const error = Object.assign(new AggregateError(primary ? [primary, cleanupError] : [cleanupError],
            '冷读原租约未确认释放', { cause: primary ?? cleanupError }),
          { code: 'DSHT_CREATOR_COLD_RELEASE_UNKNOWN', unknown: true, commitStatus: 'unknown' });
          residual = { input: structuredClone(input), session, error }; throw error;
        }
        if (primary) throw primary;
        current(); return value;
      });
    },
  });
}

/** Private per-HTTP-owner read state. Uses the original binding's same-request recovery. */
export function createAppliedCopyHttpReader(native, authorize) {
  let pending, active = false;
  return Object.freeze({
    get busy() { return Boolean(pending); },
    async read(input) {
      check(!active, 'CREATOR_PROJECT_BUSY', '原同副本读取仍在执行');
      active = true;
      try {
      exact(input, ['projectId', 'checkpoint']);
      check(uuid.test(input.projectId) && input.checkpoint?.projectId === input.projectId,
        'CREATOR_INPUT_INVALID', '需要本项目完整确认头');
      check(native.capabilities?.appliedCopyRead === true, 'CREATOR_OWNER_UNAVAILABLE', '原端未接同副本冷读');
      check(authorize({ operation: 'state', projectId: input.projectId, origin: null }) === true,
        'CREATOR_PROJECT_FORBIDDEN', '本实例项目读取未授权');
      if (pending) {
        pending.scope.assertCurrent();
        check(same(pending.input, input), 'CREATOR_PROJECT_BUSY', '只可核对原同项目读取');
        if (pending.releaseUnknown) {
          try { await native.withReservation(null, lease => lease.request({ operation: 'read-applied-copy', ...input })); }
          catch (error) {
            if (error.coldLeaseReleased === true) pending = undefined;
            else if (error.code === 'DSHT_CREATOR_OWNER_UNKNOWN') pending.releaseUnknown = false;
            // A second failed close still holds the original Session, including raw EIO.
            throw error;
          }
          throw Object.assign(new Error('原释放失败终态必须保留'), { code: 'DSHT_CREATOR_COLD_RELEASE_UNKNOWN' });
        }
        const terminal = await native.recoverConfirmedProjectReceipt(input);
        pending.scope.assertCurrent();
        check(terminal.operation === 'read-applied-copy', 'CREATOR_COLD_OPEN_SCOPE', '原终态不是这次冷读');
        if (!terminal.ok) {
          const error = Object.assign(new Error(terminal.error?.message ?? '原冷读失败', { cause: terminal.error }),
            { code: terminal.error?.code ?? 'DSHT_CREATOR_OWNER' });
          if (terminal.error?.coldLeaseReleased === true) pending = undefined;
          else if (error.code === 'DSHT_CREATOR_COLD_RELEASE_UNKNOWN') pending.releaseUnknown = true;
          else pending = undefined;
          throw error;
        }
        const value = projectAppliedCopyIdentity(terminal.value, input.projectId, input.checkpoint);
        pending = undefined; return value;
      }
      const scope = native.captureConfirmedProjectScope();
      scope.assertCurrent();
      pending = { input: structuredClone(input), scope };
      try {
        const result = await native.withReservation(null, lease => lease.request({ operation: 'read-applied-copy', ...input }));
        scope.assertCurrent();
        const value = projectAppliedCopyIdentity(result, input.projectId, input.checkpoint);
        pending = undefined; return value;
      } catch (error) {
        if (error.code === 'DSHT_CREATOR_COLD_RELEASE_UNKNOWN') pending.releaseUnknown = true;
        else if (error.code !== 'DSHT_CREATOR_OWNER_UNKNOWN' && !native.awaitingNative) pending = undefined;
        throw error;
      }
      } finally { active = false; }
    },
  });
}
