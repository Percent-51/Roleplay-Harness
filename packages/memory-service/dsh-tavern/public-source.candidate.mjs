/** Public DSH memory DTO only. Native lineage and replay use the unprojected
 * data, and the readonly native reader must compare that data before this step. */
export function projectDshPublicMemorySource(row) {
  const { ref, kind, speaker, text, sourceId, audience, order, active } = row;
  const { format, completionId, originSeq, currentSeq, messageId, partIndex, turn, source } = row.provenance;
  const { runtimeId, workId, sessionId, branchId, sourceId: refId, revision } = ref;
  return {
    ref: { runtimeId, workId, sessionId, branchId, sourceId: refId, revision }, kind, speaker, text,
    sourceId, audience, order, active,
    provenance: { format, completionId, originSeq, currentSeq, messageId, partIndex, turn, source: { kind: source.kind } },
  };
}
