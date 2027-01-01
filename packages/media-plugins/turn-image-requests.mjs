import { isDeepStrictEqual as same } from 'node:util';
import { hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { placedMediaKey } from './turn-binding.mjs';

// Two-part keys cannot be mistaken for a floor, a version bucket or an app image.
// The request only contains the checked identity and options, never scene text.
const keyOf = id => JSON.stringify(['turn-image-request', id]);
export const unresolvedImage = () => hostError('MEDIA_IMAGE_UNRESOLVED',
  '这次配图尚无确定结果。请先核对原请求与费用，不要重复生成。');

function attachedImage(entries, row) {
  const floor = entries[placedMediaKey(row.binding)]?.[row.stamp];
  return floor?.attachments.find(a => a.kind === 'image' && a.attachmentId === row.attachmentId);
}

export function imageReceipts(entries, current) {
  const receipts = [];
  for (const [key, row] of Object.entries(entries ?? {})) {
    if (row?.binding !== current.binding || row.stamp !== current.stamp || !row.request || key !== keyOf(row.request.requestId)) continue;
    const { requestId, placement, workspaceId, branchId } = row.request;
    if (placement.displayRevision !== current.page.displayRevision || workspaceId !== current.workspaceId || branchId !== current.branchId) continue;
    // A session import can replace the pictures without changing the local
    // purchase history. A missing picture is not permission to buy it again.
    const status = row.status === 'attached' && !attachedImage(entries, row) ? 'unresolved' : row.status;
    receipts.push({ requestId, afterBlockId: placement.afterBlockId, status,
      ...(status === 'attached' ? { attachmentId: row.attachmentId } : {}) });
  }
  return receipts;
}

// Also used by place(). Move a legacy floor only when this is its actual
// candidate. Leave unrelated swipes alone, including their audio.
export function versionedFloor(entries, { binding, stamp, source, legacy }) {
  const bucket = entries[placedMediaKey(binding)] ??= {};
  if (bucket[stamp]) return bucket[stamp];
  const key = Object.hasOwn(entries, binding) ? binding : legacy;
  const existing = entries[key];
  if (existing?.source !== source || (existing.stamp && existing.stamp !== stamp)) {
    return bucket[stamp] = { source, stamp, attachments: [] };
  }
  // Earlier AT writes copied the four-part attachment prefix to the scoped key.
  const old = entries[legacy];
  if (legacy !== key && old?.source === source && !old.stamp &&
      same(old.attachments, existing.attachments.slice(0, old.attachments.length))) delete entries[legacy];
  delete entries[key];
  return bucket[stamp] = { ...existing, stamp };
}

function previousResult(entries, row, reservation) {
  if (!same(row.request, reservation.request) || row.binding !== reservation.binding || row.stamp !== reservation.stamp)
    throw hostError('MEDIA_IMAGE_REQUEST_CONFLICT', '配图请求号已用于其他内容或参数。');
  if (row.status === 'not-sent') return { status: row.status, error: row.error };
  if (row.status !== 'attached') throw unresolvedImage();
  const attachment = attachedImage(entries, row);
  if (!attachment) throw unresolvedImage();
  return { status: 'attached', attachment, attachments: [attachment], ...row.promptInfo };
}

// Keep the file queue short: providers run only AFTER the reservation is durable.
// An interrupted process leaves an unresolved receipt, not permission to retry.
export async function reserveImage(storage, request, page, check) {
  const key = keyOf(request.requestId);
  const reservation = { binding: page.binding, stamp: page.stamp, request, status: 'unresolved' };
  const previous = await storage.change((entries = {}) => {
    check();
    if (Object.hasOwn(entries, key)) return { value: entries, result: previousResult(entries, entries[key], reservation) };
    if (imageReceipts(entries, page).some(r => r.afterBlockId === request.placement.afterBlockId && r.status === 'unresolved'))
      throw unresolvedImage();
    entries[key] = reservation;
    return { value: entries };
  });
  if (previous) return { previous };
  return {
    finish(result) {
      return storage.change(entries => {
        if (!same(entries?.[key], reservation)) throw unresolvedImage();
        if (result.status === 'not-sent') {
          entries[key] = { ...reservation, ...result };
        } else {
          const { attachment, attachments, status, ...promptInfo } = result;
          if (status !== 'attached' || attachments.length !== 1 || attachment.kind !== 'image') throw unresolvedImage();
          const floor = versionedFloor(entries, page);
          if (floor.source !== page.source || floor.stamp !== page.stamp) throw unresolvedImage();
          attachment.placement = request.placement;
          floor.attachments.push(attachment);
          entries[key] = { ...reservation, status, attachmentId: attachment.attachmentId, promptInfo };
        }
        return { value: entries, result };
      });
    },
  };
}
