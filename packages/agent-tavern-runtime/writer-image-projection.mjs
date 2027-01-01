const imageUri = /\bdata:image\/[^\s"'<>\\)\]}]*/giu;
const base64Image = /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9!#$&^_.+-]+=[a-z0-9!#$&^_.+%-]+)*;base64,([A-Za-z0-9+/]+={0,2})$/iu;
const textImage = /^data:image\/[a-z0-9.+-]+;(?:utf8|charset=utf-8),/iu;

export const embeddedImageMarker = 'asset:embedded-image';

function binaryImage(uri) {
  const payload = uri.match(base64Image)?.[1];
  return payload && (payload.includes('=') ? payload.length % 4 === 0 : payload.length % 4 !== 1);
}

// Match before slicing. An isolated base64 substring is indistinguishable
// from normal prose; only the authorized original establishes its address.
export function writerImageRanges(text) {
  const ranges = [];
  let previous = 0, start = 0;
  for (const { 0: uri, index } of text.matchAll(imageUri)) {
    if (!binaryImage(uri)) continue;
    for (const point of text.slice(previous, index)) start++;
    // Every character of a recognized URI is ASCII.
    ranges.push([start, start + uri.length]);
    start += uri.length;
    previous = index + uri.length;
  }
  return ranges;
}

/** Only the model copy loses binary resources; source text and image labels stay intact. */
export function projectWriterImageText(text, cuts) {
  if (!cuts?.length) return projectText(text);
  // History cuts and replace offsets are both UTF-16 positions in this reply.
  // A cut inside a replaced URI cannot divide the writer's single image marker.
  const moved = [];
  let index = 0, shift = 0;
  function through(end) {
    while (index < cuts.length && cuts[index] <= end) moved.push(cuts[index++] + shift);
  }
  const projection = projectText(text, undefined, (start, end) => {
    through(start);
    while (index < cuts.length && cuts[index] < end) index++;
    shift += embeddedImageMarker.length - (end - start);
  });
  through(text.length);
  return { ...projection, cuts: moved };
}

function projectText(text, literalEnds, onImage) {
  const diagnostics = []; let replaced = 0;
  const projected = text.replace(imageUri, (uri, offset) => {
    if (literalEnds?.get(offset) === offset + uri.length) return uri;
    if (textImage.test(uri)) return uri;
    if (!binaryImage(uri)) {
      diagnostics.push({ code: 'WRITER_IMAGE_URI_UNPROJECTED', offset,
        message: '内嵌图片的类型、编码或Base64语法无法识别；模型文本保留原URI。' });
      return uri;
    }
    replaced++;
    onImage?.(offset, offset + uri.length);
    return embeddedImageMarker;
  });
  return { text: projected, replaced, diagnostics };
}

// Directory offsets refer to code points in the serialized page. RegExp
// offsets refer to UTF-16 units in this particular transport message.
function literalEnds(content, ranges, prefix = 0) {
  const ends = new Map();
  let index = 0, unit = 0;
  for (const [start, end] of ranges) {
    while (index < start) {
      unit += content.codePointAt(unit) > 0xffff ? 2 : 1;
      index++;
    }
    ends.set(prefix + unit, prefix + unit + end - start);
  }
  return ends;
}

const previews = new WeakMap(), reads = new WeakMap(), replaySources = new WeakMap();
export function bindDirectoryPreview(selection, message, prefix, page, locate) {
  const ranges = locate(page);
  if (ranges.length) previews.set(selection, { message, prefix, content: JSON.stringify(page), ranges, locate });
}

// An interrupted request reuses its issued messages, but the tools of the
// new attempt. Do not transfer old call aliases to the new tool loop.
export function rebindDirectoryPreview(source, target, fresh) {
  if (fresh !== source) replaySources.set(target.contextSelection, fresh.contextSelection);
  const preview = previews.get(source.contextSelection);
  if (!preview) return;
  const message = target.messages[source.messages.indexOf(preview.message)];
  if (message?.content === preview.message.content) previews.set(target.contextSelection, { ...preview, message });
}

// The only edits here are a host-owned memory prefix and optional directory
// summaries. Their untouched suffix locates the new field without a text search.
export function moveDirectoryPreview(selection, message, content, menu) {
  const preview = previews.get(selection);
  if (preview?.message !== message || !message.content.startsWith(preview.prefix + preview.content)) return;
  const suffix = message.content.slice(preview.prefix.length + preview.content.length);
  const page = menu?.replacement ?? preview.content;
  if (!content.endsWith(page + suffix)) return;
  preview.prefix = content.slice(0, content.length - suffix.length - page.length);
  preview.content = page;
  if (menu) preview.ranges = preview.locate(menu.projected);
}

// A provider may reuse the call alias. A page is bound to its actual
// execution, its position among this attempt's tool results and its wire copy.
export function bindDirectoryRead(selection, prior, slot, receipt, content, ranges) {
  let bySlot = reads.get(selection);
  if (!ranges.length) { bySlot?.delete(slot); return; }
  if (!bySlot) reads.set(selection, bySlot = new Map());
  bySlot.set(slot, { prior, receipt, content, ends: literalEnds(content, ranges) });
}

/** Shared by the assembled writer request and every subsequent tool round. */
export function projectWriterImageRequest(request, source = request) {
  const preview = previews.get(source.contextSelection);
  const previewSlot = preview && source.messages.indexOf(preview.message);
  const bySlot = reads.get(replaySources.get(source.contextSelection) ?? source.contextSelection);
  const calls = bySlot && request.messages.flatMap(row => row.role === 'assistant' && row.tool_calls || []);
  const carried = bySlot && source.messages.filter(row => row.role === 'tool').length;
  let slot = 0;
  let replaced = 0; const diagnostics = [];
  const messages = request.messages.map((message, messageIndex) => {
    if (typeof message.content !== 'string') return message;
    let ends;
    if (bySlot && message.role === 'tool') {
      const index = slot - carried, call = calls[slot++], record = bySlot.get(index);
      if (record && record.prior[index] === record.receipt && record.content === message.content &&
          record.receipt.toolCallId === message.tool_call_id && call?.id === message.tool_call_id &&
          call.function.name === record.receipt.name && call.function.arguments === JSON.stringify(record.receipt.input))
        ends = record.ends;
    } else if (messageIndex === previewSlot && message.role === preview.message.role && message.kind === preview.message.kind &&
        message.nativeWriterTail === preview.message.nativeWriterTail && message.content.startsWith(preview.prefix) &&
        message.content.startsWith(preview.content, preview.prefix.length)) {
      ends = literalEnds(preview.content, preview.ranges, preview.prefix.length);
    }
    const projection = projectText(message.content, ends);
    replaced += projection.replaced;
    diagnostics.push(...projection.diagnostics.map(row => ({ messageIndex, ...row })));
    return projection.text === message.content ? message : { ...message, content: projection.text };
  });
  if (preview && source === request && previewSlot >= 0 && messages[previewSlot] !== preview.message) {
    preview.message = messages[previewSlot];
    preview.prefix = projectWriterImageText(preview.prefix).text;
  }
  if (!replaced && !diagnostics.length) return request;
  const cache = request.cache && replaced ? { ...request.cache } : undefined;
  if (cache) {
    if (cache.staticPrefixBytes) cache.staticPrefixBytes += Buffer.byteLength(messages[0].content) - Buffer.byteLength(request.messages[0].content);
    const bytes = messages.reduce((total, row) => total + Buffer.byteLength(row.content ?? ''), 0);
    cache.dynamicBytes = bytes - cache.staticPrefixBytes;
    cache.staticShare = cache.staticPrefixBytes / bytes;
  }
  return { ...request, messages, ...(cache ? { cache } : {}), assetProjection: { replaced, diagnostics } };
}
